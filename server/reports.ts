import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import type { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';
import { resolveSafeReportPath, sanitizeCsvCell } from './security.ts';
import type { AlertRow, DeviceRow, ReportRow } from './types.ts';

interface DeviceReportSummary {
  id: number;
  name: string;
  host: string;
  currentStatus: string;
  totalChecks: number;
  successfulChecks: number;
  uptimePercent: number | null;
  avgLatencyMs: number | null;
  avgPacketLoss: number | null;
  offlineEvents: number;
}

export function buildReportData(
  db: DatabaseSync,
  userId: number,
  periodStart: string,
  periodEnd: string
) {
  const devices = db
    .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY name ASC')
    .all(userId) as unknown as DeviceRow[];

  const summaries: DeviceReportSummary[] = devices.map((device) => {
    const stats = db
      .prepare(
        `SELECT
          COUNT(*) AS total_valid,
          SUM(CASE WHEN status IN ('online', 'slow') THEN 1 ELSE 0 END) AS ok_count,
          AVG(CASE WHEN response_ms IS NOT NULL THEN response_ms END) AS avg_ms,
          AVG(packet_loss) AS avg_loss,
          SUM(CASE WHEN status = 'offline' THEN 1 ELSE 0 END) AS offline_cnt
         FROM monitoring_checks
         WHERE device_id = ? AND user_id = ? AND is_valid = 1
           AND checked_at >= ? AND checked_at <= ?`
      )
      .get(device.id, userId, periodStart, periodEnd) as {
      total_valid: number;
      ok_count: number | null;
      avg_ms: number | null;
      avg_loss: number | null;
      offline_cnt: number | null;
    };

    const total = stats.total_valid || 0;
    const ok = stats.ok_count || 0;

    return {
      id: device.id,
      name: device.name,
      host: device.host,
      currentStatus: device.current_status,
      totalChecks: total,
      successfulChecks: ok,
      uptimePercent: total > 0 ? Number(((ok / total) * 100).toFixed(2)) : null,
      avgLatencyMs: stats.avg_ms !== null ? Number(stats.avg_ms.toFixed(2)) : null,
      avgPacketLoss: stats.avg_loss !== null ? Number(stats.avg_loss.toFixed(2)) : null,
      offlineEvents: stats.offline_cnt || 0,
    };
  });

  const alerts = db
    .prepare(
      `SELECT * FROM alerts
       WHERE user_id = ? AND created_at >= ? AND created_at <= ?
       ORDER BY created_at DESC LIMIT 200`
    )
    .all(userId, periodStart, periodEnd) as unknown as AlertRow[];

  const withUptime = summaries.filter((s) => s.uptimePercent !== null);
  const withLatency = summaries.filter((s) => s.avgLatencyMs !== null);
  const withLoss = summaries.filter((s) => s.avgPacketLoss !== null);

  const avgUptime =
    withUptime.length > 0
      ? Number(
          (
            withUptime.reduce((acc, s) => acc + (s.uptimePercent ?? 0), 0) /
            withUptime.length
          ).toFixed(2)
        )
      : null;

  const avgLatencyMs =
    withLatency.length > 0
      ? Number(
          (
            withLatency.reduce((acc, s) => acc + (s.avgLatencyMs ?? 0), 0) /
            withLatency.length
          ).toFixed(2)
        )
      : null;

  const avgPacketLoss =
    withLoss.length > 0
      ? Number(
          (
            withLoss.reduce((acc, s) => acc + (s.avgPacketLoss ?? 0), 0) /
            withLoss.length
          ).toFixed(2)
        )
      : null;

  return {
    devices: summaries,
    alerts,
    avgUptime,
    avgLatencyMs,
    avgPacketLoss,
    deviceCount: devices.length,
  };
}

function makeReportFileName(format: 'pdf' | 'csv'): string {
  const token = crypto.randomBytes(12).toString('hex');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `netwatch_${stamp}_${token}.${format}`;
}

export function generateCsvReport(
  db: DatabaseSync,
  userId: number,
  userEmail: string,
  title: string,
  periodStart: string,
  periodEnd: string
): ReportRow {
  fs.mkdirSync(config.reportsDir, { recursive: true });
  const data = buildReportData(db, userId, periodStart, periodEnd);
  const generatedAt = new Date().toISOString();

  const lines: string[] = [];
  lines.push(['NetWatch Network Monitoring Report'].map(sanitizeCsvCell).join(','));
  lines.push(['Title', title].map(sanitizeCsvCell).join(','));
  lines.push(['Account', userEmail].map(sanitizeCsvCell).join(','));
  lines.push(['Period Start', periodStart].map(sanitizeCsvCell).join(','));
  lines.push(['Period End', periodEnd].map(sanitizeCsvCell).join(','));
  lines.push(['Generated At', generatedAt].map(sanitizeCsvCell).join(','));
  lines.push(
    ['Devices', data.deviceCount, 'Avg Uptime (%)', data.avgUptime ?? 'N/A', 'Avg Latency (ms)', data.avgLatencyMs ?? 'N/A', 'Avg Packet Loss (%)', data.avgPacketLoss ?? 'N/A']
      .map(sanitizeCsvCell)
      .join(',')
  );
  lines.push('');
  lines.push('Device Summary');
  lines.push(
    ['Device Name', 'Host / IP', 'Current Status', 'Valid Checks', 'Successful Checks', 'Uptime (%)', 'Avg Response (ms)', 'Avg Packet Loss (%)', 'Offline Events']
      .map(sanitizeCsvCell)
      .join(',')
  );
  for (const d of data.devices) {
    lines.push(
      [
        d.name,
        d.host,
        d.currentStatus,
        d.totalChecks,
        d.successfulChecks,
        d.uptimePercent ?? 'N/A',
        d.avgLatencyMs ?? 'N/A',
        d.avgPacketLoss ?? 'N/A',
        d.offlineEvents,
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }

  lines.push('');
  lines.push('Alert History');
  lines.push(
    ['Timestamp', 'Severity', 'Type', 'Device', 'Status', 'Description']
      .map(sanitizeCsvCell)
      .join(',')
  );
  for (const a of data.alerts) {
    lines.push(
      [a.created_at, a.severity, a.alert_type, a.device_name, a.status, a.description]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }

  const content = lines.join('\r\n') + '\r\n';
  const fileName = makeReportFileName('csv');
  const fullPath = resolveSafeReportPath(fileName);
  if (!fullPath) {
    throw new Error('Could not resolve safe report path.');
  }

  fs.writeFileSync(fullPath, content, { encoding: 'utf8', mode: 0o600 });
  const stat = fs.statSync(fullPath);

  const res = db
    .prepare(`
      INSERT INTO reports (
        user_id, title, format, period_start, period_end, device_count,
        avg_uptime, avg_latency_ms, avg_packet_loss, file_name, file_size_bytes, created_at
      ) VALUES (?, ?, 'csv', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      userId,
      title,
      periodStart,
      periodEnd,
      data.deviceCount,
      data.avgUptime,
      data.avgLatencyMs,
      data.avgPacketLoss,
      fileName,
      stat.size,
      generatedAt
    );

  return db
    .prepare('SELECT * FROM reports WHERE id = ?')
    .get(Number(res.lastInsertRowid)) as unknown as ReportRow;
}

export async function generatePdfReport(
  db: DatabaseSync,
  userId: number,
  userEmail: string,
  title: string,
  periodStart: string,
  periodEnd: string
): Promise<ReportRow> {
  fs.mkdirSync(config.reportsDir, { recursive: true });
  const data = buildReportData(db, userId, periodStart, periodEnd);
  const generatedAt = new Date().toISOString();
  const fileName = makeReportFileName('pdf');
  const fullPath = resolveSafeReportPath(fileName);
  if (!fullPath) {
    throw new Error('Could not resolve safe report path.');
  }

  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const stream = fs.createWriteStream(fullPath, { mode: 0o600 });
    doc.pipe(stream);

    // Header band
    doc.rect(0, 0, doc.page.width, 96).fill('#0b1628');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text('NetWatch', 48, 28);
    doc.fillColor('#93c5fd').font('Helvetica').fontSize(10).text('Network Monitoring Report', 48, 54);
    doc.fillColor('#e2e8f0').fontSize(9).text(`Generated ${generatedAt.slice(0, 19).replace('T', ' ')} UTC`, 48, 70);

    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(14).text(title, 48, 120);
    doc
      .fillColor('#475569')
      .font('Helvetica')
      .fontSize(9.5)
      .text(`Account: ${userEmail}`, 48, 140)
      .text(`Period: ${periodStart.slice(0, 10)} to ${periodEnd.slice(0, 10)}`, 48, 154);

    // Summary KPI strip
    const kpiTop = 180;
    const cardW = (doc.page.width - 96 - 24) / 4;
    const kpis = [
      { label: 'Monitored Devices', value: String(data.deviceCount) },
      { label: 'Average Uptime', value: data.avgUptime !== null ? `${data.avgUptime}%` : 'No data' },
      { label: 'Avg Response', value: data.avgLatencyMs !== null ? `${data.avgLatencyMs} ms` : 'No data' },
      { label: 'Avg Packet Loss', value: data.avgPacketLoss !== null ? `${data.avgPacketLoss}%` : 'No data' },
    ];
    kpis.forEach((k, i) => {
      const x = 48 + i * (cardW + 8);
      doc.roundedRect(x, kpiTop, cardW, 54, 6).fillAndStroke('#f8fafc', '#e2e8f0');
      doc.fillColor('#64748b').font('Helvetica').fontSize(8).text(k.label, x + 10, kpiTop + 12, { width: cardW - 20 });
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(13).text(k.value, x + 10, kpiTop + 28, { width: cardW - 20 });
    });

    let y = 258;
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(12).text('Device Summary', 48, y);
    y += 20;

    if (data.devices.length === 0) {
      doc.fillColor('#64748b').font('Helvetica').fontSize(9.5).text('No devices were registered for this account during the selected period.', 48, y);
      y += 28;
    } else {
      // Table header
      doc.rect(48, y, doc.page.width - 96, 20).fill('#e2e8f0');
      doc.fillColor('#1e293b').font('Helvetica-Bold').fontSize(8);
      doc.text('Device', 54, y + 6, { width: 118 });
      doc.text('Host / IP', 174, y + 6, { width: 100 });
      doc.text('Status', 278, y + 6, { width: 52 });
      doc.text('Uptime', 332, y + 6, { width: 54 });
      doc.text('Latency', 388, y + 6, { width: 56 });
      doc.text('Loss', 446, y + 6, { width: 46 });
      doc.text('Offline', 494, y + 6, { width: 48 });
      y += 22;

      for (const d of data.devices) {
        if (y > doc.page.height - 90) {
          doc.addPage();
          y = 48;
        }
        doc.fillColor('#0f172a').font('Helvetica').fontSize(8);
        doc.text(d.name, 54, y + 4, { width: 118, ellipsis: true });
        doc.text(d.host, 174, y + 4, { width: 100, ellipsis: true });
        doc.text(d.currentStatus, 278, y + 4, { width: 52 });
        doc.text(d.uptimePercent !== null ? `${d.uptimePercent}%` : '—', 332, y + 4, { width: 54 });
        doc.text(d.avgLatencyMs !== null ? `${d.avgLatencyMs} ms` : '—', 388, y + 4, { width: 56 });
        doc.text(d.avgPacketLoss !== null ? `${d.avgPacketLoss}%` : '—', 446, y + 4, { width: 46 });
        doc.text(String(d.offlineEvents), 494, y + 4, { width: 48 });
        y += 18;
        doc.moveTo(48, y).lineTo(doc.page.width - 48, y).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
      }
      y += 18;
    }

    if (y > doc.page.height - 140) {
      doc.addPage();
      y = 48;
    }

    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(12).text(`Alert History (${data.alerts.length})`, 48, y);
    y += 18;

    if (data.alerts.length === 0) {
      doc.fillColor('#64748b').font('Helvetica').fontSize(9.5).text('No alerts recorded during this reporting period.', 48, y);
    } else {
      for (const a of data.alerts.slice(0, 40)) {
        if (y > doc.page.height - 72) {
          doc.addPage();
          y = 48;
        }
        const sevColor = a.severity === 'critical' ? '#dc2626' : a.severity === 'warning' ? '#d97706' : '#2563eb';
        doc.fillColor(sevColor).font('Helvetica-Bold').fontSize(8).text(a.severity.toUpperCase(), 48, y, { width: 56 });
        doc.fillColor('#334155').font('Helvetica-Bold').fontSize(8.5).text(`${a.title} · ${a.device_name}`, 108, y, { width: 290, ellipsis: true });
        doc.fillColor('#64748b').font('Helvetica').fontSize(7.5).text(a.created_at.slice(0, 19).replace('T', ' '), 404, y, { width: 140, align: 'right' });
        y += 12;
        doc.fillColor('#475569').font('Helvetica').fontSize(8).text(a.description, 108, y, { width: doc.page.width - 156 });
        y += doc.heightOfString(a.description, { width: doc.page.width - 156 }) + 10;
        doc.moveTo(48, y - 4).lineTo(doc.page.width - 48, y - 4).strokeColor('#f1f5f9').lineWidth(0.5).stroke();
      }
    }

    doc
      .fillColor('#94a3b8')
      .font('Helvetica')
      .fontSize(8)
      .text(
        'Note: Uptime % = (Successful valid monitoring checks / Total valid monitoring checks) x 100. Invalid probe errors are excluded from the denominator.',
        48,
        doc.page.height - 46,
        { width: doc.page.width - 96 }
      );

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });

  const stat = fs.statSync(path.resolve(fullPath));
  const res = db
    .prepare(`
      INSERT INTO reports (
        user_id, title, format, period_start, period_end, device_count,
        avg_uptime, avg_latency_ms, avg_packet_loss, file_name, file_size_bytes, created_at
      ) VALUES (?, ?, 'pdf', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      userId,
      title,
      periodStart,
      periodEnd,
      data.deviceCount,
      data.avgUptime,
      data.avgLatencyMs,
      data.avgPacketLoss,
      fileName,
      stat.size,
      generatedAt
    );

  return db
    .prepare('SELECT * FROM reports WHERE id = ?')
    .get(Number(res.lastInsertRowid)) as unknown as ReportRow;
}

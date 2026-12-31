import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import net from 'node:net';
import { promisify } from 'node:util';
import type { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';
import { isPrivateOrBlockedIp, validateMonitorHost } from './security.ts';
import type { DeviceRow, MonitoringCheckRow, UserRow } from './types.ts';

const execFileAsync = promisify(execFile);

export interface ProbeOutcome {
  reachable: boolean;
  responseMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  packetLoss: number;
  packetsSent: number;
  packetsReceived: number;
  probeMethod: 'icmp' | 'tcp' | 'error';
  errorMessage: string | null;
  isValid: boolean;
}

let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let cycleInProgress = false;
let lastSchedulerCycleAt: string | null = null;

export function getSchedulerMeta() {
  return {
    tickIntervalSec: Math.round(config.schedulerTickMs / 1000),
    running: schedulerTimer !== null,
    cycleInProgress,
    lastCycleAt: lastSchedulerCycleAt,
  };
}

async function resolveAndVerifyTarget(host: string): Promise<{ ok: boolean; ip?: string; error?: string }> {
  const validated = validateMonitorHost(host);
  if (!validated.valid) {
    return { ok: false, error: validated.error || 'Target host validation failed.' };
  }

  if (net.isIP(validated.host) !== 0) {
    const check = isPrivateOrBlockedIp(validated.host);
    if (check.blocked) {
      return { ok: false, error: check.reason || 'Target IP is restricted.' };
    }
    return { ok: true, ip: validated.host };
  }

  try {
    const records = await dns.lookup(validated.host, { all: true });
    if (!records || records.length === 0) {
      return { ok: false, error: `DNS lookup returned no addresses for ${validated.host}.` };
    }
    // Block if ANY resolved address points to loopback, private, link-local, or cloud metadata ranges.
    for (const rec of records) {
      const check = isPrivateOrBlockedIp(rec.address);
      if (check.blocked) {
        return {
          ok: false,
          error: `Resolved address for ${validated.host} is restricted (${check.reason}).`,
        };
      }
    }
    return { ok: true, ip: records[0].address };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'DNS lookup failed.';
    return { ok: false, error: `DNS lookup failed for ${validated.host}: ${msg}` };
  }
}

function parseLinuxPingOutput(output: string, defaultSent: number): Partial<ProbeOutcome> {
  let packetsSent = defaultSent;
  let packetsReceived = 0;
  let packetLoss = 100;

  const statsMatch = output.match(/(\d+)\s+packets transmitted,\s+(\d+)\s+(?:packets\s+)?received/i);
  if (statsMatch) {
    packetsSent = Number.parseInt(statsMatch[1], 10);
    packetsReceived = Number.parseInt(statsMatch[2], 10);
    packetLoss = packetsSent > 0 ? Number((((packetsSent - packetsReceived) / packetsSent) * 100).toFixed(1)) : 100;
  } else {
    const lossMatch = output.match(/([\d.]+)%\s+packet loss/i);
    if (lossMatch) {
      packetLoss = Number.parseFloat(lossMatch[1]);
    }
  }

  let minMs: number | null = null;
  let responseMs: number | null = null;
  let maxMs: number | null = null;
  let jitterMs: number | null = null;

  const rttMatch = output.match(/(?:rtt|round-trip)\s+min\/avg\/max\/(?:mdev|stddev)\s*=\s*([\d.]+)\/([\d.]+)\/([\d.]+)\/([\d.]+)/i);
  if (rttMatch) {
    minMs = Number.parseFloat(rttMatch[1]);
    responseMs = Number.parseFloat(rttMatch[2]);
    maxMs = Number.parseFloat(rttMatch[3]);
    jitterMs = Number.parseFloat(rttMatch[4]);
  } else {
    const times = Array.from(output.matchAll(/time[=<]\s*([\d.]+)\s*ms/gi)).map((m) =>
      Number.parseFloat(m[1])
    );
    if (times.length > 0) {
      minMs = Math.min(...times);
      maxMs = Math.max(...times);
      responseMs = Number((times.reduce((a, b) => a + b, 0) / times.length).toFixed(2));
      if (times.length > 1) {
        const mean = responseMs;
        const variance = times.reduce((acc, t) => acc + (t - mean) ** 2, 0) / times.length;
        jitterMs = Number(Math.sqrt(variance).toFixed(2));
      } else {
        jitterMs = 0;
      }
    }
  }

  return { packetsSent, packetsReceived, packetLoss, minMs, responseMs, maxMs, jitterMs };
}

function tcpProbeOnce(ip: string, port: number, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    const start = performance.now();
    const socket = net.createConnection({ host: ip, port });
    let settled = false;

    const finish = (latency: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(latency);
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      const elapsed = Number((performance.now() - start).toFixed(2));
      finish(elapsed);
    });
    socket.on('timeout', () => finish(null));
    socket.on('error', () => finish(null));
  });
}

async function runTcpFallback(ip: string): Promise<ProbeOutcome> {
  const attempts = 3;
  const portsToTry = [443, 80];
  let bestPort = 443;

  // Detect responsive port on first quick attempt
  const probe443 = await tcpProbeOnce(ip, 443, 2000);
  const results: Array<number | null> = [];
  if (probe443 !== null) {
    bestPort = 443;
    results.push(probe443);
  } else {
    const probe80 = await tcpProbeOnce(ip, 80, 2000);
    if (probe80 !== null) {
      bestPort = 80;
      results.push(probe80);
    } else {
      results.push(null);
    }
  }

  for (let i = 1; i < attempts; i++) {
    results.push(await tcpProbeOnce(ip, bestPort, 2000));
  }

  const okTimes = results.filter((t): t is number => t !== null);
  const received = okTimes.length;
  const loss = Number((((attempts - received) / attempts) * 100).toFixed(1));

  if (received === 0) {
    return {
      reachable: false,
      responseMs: null,
      minMs: null,
      maxMs: null,
      jitterMs: null,
      packetLoss: 100,
      packetsSent: attempts,
      packetsReceived: 0,
      probeMethod: 'tcp',
      errorMessage: 'Host did not respond to TCP connectivity checks on ports 443 or 80.',
      isValid: true,
    };
  }

  const avg = Number((okTimes.reduce((a, b) => a + b, 0) / received).toFixed(2));
  const minMs = Number(Math.min(...okTimes).toFixed(2));
  const maxMs = Number(Math.max(...okTimes).toFixed(2));
  const variance = okTimes.reduce((acc, t) => acc + (t - avg) ** 2, 0) / received;
  const jitterMs = Number(Math.sqrt(variance).toFixed(2));

  return {
    reachable: true,
    responseMs: avg,
    minMs,
    maxMs,
    jitterMs,
    packetLoss: loss,
    packetsSent: attempts,
    packetsReceived: received,
    probeMethod: 'tcp',
    errorMessage: null,
    isValid: true,
  };
}

export async function probeHost(host: string): Promise<ProbeOutcome> {
  const target = await resolveAndVerifyTarget(host);
  if (!target.ok || !target.ip) {
    return {
      reachable: false,
      responseMs: null,
      minMs: null,
      maxMs: null,
      jitterMs: null,
      packetLoss: 100,
      packetsSent: 0,
      packetsReceived: 0,
      probeMethod: 'error',
      errorMessage: target.error || 'Target validation failed.',
      isValid: false,
    };
  }

  const packets = 3;
  const isV6 = net.isIP(target.ip) === 6;
  const pingArgs = isV6
    ? ['-6', '-c', String(packets), '-W', '2', '-i', '0.2', target.ip]
    : ['-c', String(packets), '-W', '2', '-i', '0.2', target.ip];

  try {
    const { stdout, stderr } = await execFileAsync('ping', pingArgs, {
      timeout: 8000,
      maxBuffer: 1024 * 64,
    });
    const parsed = parseLinuxPingOutput(`${stdout}\n${stderr}`, packets);
    const received = parsed.packetsReceived ?? 0;
    const sent = parsed.packetsSent ?? packets;
    const loss = parsed.packetLoss ?? 100;

    return {
      reachable: received > 0,
      responseMs: parsed.responseMs !== null && parsed.responseMs !== undefined ? Number(parsed.responseMs.toFixed(2)) : null,
      minMs: parsed.minMs !== null && parsed.minMs !== undefined ? Number(parsed.minMs.toFixed(2)) : null,
      maxMs: parsed.maxMs !== null && parsed.maxMs !== undefined ? Number(parsed.maxMs.toFixed(2)) : null,
      jitterMs: parsed.jitterMs !== null && parsed.jitterMs !== undefined ? Number(parsed.jitterMs.toFixed(2)) : null,
      packetLoss: loss,
      packetsSent: sent,
      packetsReceived: received,
      probeMethod: 'icmp',
      errorMessage: received === 0 ? 'ICMP echo requests timed out (100% packet loss).' : null,
      isValid: true,
    };
  } catch (err: unknown) {
    const e = err as { code?: string | number; stdout?: string; stderr?: string; message?: string };
    const combined = `${e.stdout ?? ''}\n${e.stderr ?? ''}`;

    // If ping ran and returned exit code 1 (normal host unreachable / 100% loss), record actual ICMP failure.
    if (typeof e.code === 'number' && /packets transmitted/i.test(combined)) {
      const parsed = parseLinuxPingOutput(combined, packets);
      const received = parsed.packetsReceived ?? 0;
      return {
        reachable: received > 0,
        responseMs: parsed.responseMs !== null && parsed.responseMs !== undefined ? Number(parsed.responseMs.toFixed(2)) : null,
        minMs: parsed.minMs !== null && parsed.minMs !== undefined ? Number(parsed.minMs.toFixed(2)) : null,
        maxMs: parsed.maxMs !== null && parsed.maxMs !== undefined ? Number(parsed.maxMs.toFixed(2)) : null,
        jitterMs: parsed.jitterMs !== null && parsed.jitterMs !== undefined ? Number(parsed.jitterMs.toFixed(2)) : null,
        packetLoss: parsed.packetLoss ?? 100,
        packetsSent: parsed.packetsSent ?? packets,
        packetsReceived: received,
        probeMethod: 'icmp',
        errorMessage: received === 0 ? 'Host unreachable (100% ICMP packet loss).' : null,
        isValid: true,
      };
    }

    // If ping binary is missing or raw ICMP socket permission is denied by the OS, fall back cleanly to TCP probe.
    const permissionOrMissing =
      e.code === 'ENOENT' ||
      /operation not permitted|permission denied|socket: /i.test(combined + (e.message ?? ''));
    if (permissionOrMissing) {
      return runTcpFallback(target.ip);
    }

    return {
      reachable: false,
      responseMs: null,
      minMs: null,
      maxMs: null,
      jitterMs: null,
      packetLoss: 100,
      packetsSent: packets,
      packetsReceived: 0,
      probeMethod: 'error',
      errorMessage: (e.stderr || e.message || 'Monitoring check failed.').trim().slice(0, 260),
      isValid: false,
    };
  }
}

function insertAlert(
  db: DatabaseSync,
  payload: {
    deviceId: number;
    deviceName: string;
    userId: number;
    alertType: 'high_latency' | 'device_offline' | 'packet_loss' | 'device_recovered' | 'check_failed';
    severity: 'critical' | 'warning' | 'info';
    title: string;
    description: string;
    responseMs?: number | null;
    packetLoss?: number | null;
  }
): void {
  const now = new Date().toISOString();
  // Avoid duplicating identical active alerts back-to-back within 10 minutes
  const recentCutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  if (payload.alertType !== 'device_recovered') {
    const existing = db
      .prepare(
        `SELECT id FROM alerts
         WHERE device_id = ? AND alert_type = ? AND status = 'active' AND created_at >= ?
         LIMIT 1`
      )
      .get(payload.deviceId, payload.alertType, recentCutoff) as { id: number } | undefined;
    if (existing) {
      db.prepare(
        `UPDATE alerts SET description = ?, response_ms = ?, packet_loss = ? WHERE id = ?`
      ).run(payload.description, payload.responseMs ?? null, payload.packetLoss ?? null, existing.id);
      return;
    }
  }

  db.prepare(`
    INSERT INTO alerts (
      device_id, device_name, user_id, alert_type, severity, title, description, response_ms, packet_loss, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
  `).run(
    payload.deviceId,
    payload.deviceName,
    payload.userId,
    payload.alertType,
    payload.severity,
    payload.title,
    payload.description,
    payload.responseMs ?? null,
    payload.packetLoss ?? null,
    now
  );
}

export async function runDeviceCheck(db: DatabaseSync, device: DeviceRow): Promise<MonitoringCheckRow> {
  const prevStatus = device.current_status;
  const user = db
    .prepare(
      `SELECT id, alert_on_offline, alert_on_latency, alert_on_packet_loss, alert_on_recovery
       FROM users WHERE id = ?`
    )
    .get(device.user_id) as
    | Pick<UserRow, 'id' | 'alert_on_offline' | 'alert_on_latency' | 'alert_on_packet_loss' | 'alert_on_recovery'>
    | undefined;

  const outcome = await probeHost(device.host);
  const now = new Date().toISOString();

  let status: 'online' | 'slow' | 'offline' | 'error';
  let deviceStatus: 'online' | 'slow' | 'offline';

  if (!outcome.isValid) {
    status = 'error';
    deviceStatus = 'offline';
  } else if (!outcome.reachable) {
    status = 'offline';
    deviceStatus = 'offline';
  } else if (outcome.responseMs !== null && outcome.responseMs > device.latency_threshold_ms) {
    status = 'slow';
    deviceStatus = 'slow';
  } else if (outcome.packetLoss > 0) {
    status = 'slow';
    deviceStatus = 'slow';
  } else {
    status = 'online';
    deviceStatus = 'online';
  }

  const insertResult = db
    .prepare(`
      INSERT INTO monitoring_checks (
        device_id, user_id, status, response_ms, min_ms, max_ms, jitter_ms,
        packet_loss, packets_sent, packets_received, probe_method, error_message, is_valid, checked_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      device.id,
      device.user_id,
      status,
      outcome.responseMs,
      outcome.minMs,
      outcome.maxMs,
      outcome.jitterMs,
      outcome.packetLoss,
      outcome.packetsSent,
      outcome.packetsReceived,
      outcome.probeMethod,
      outcome.errorMessage,
      outcome.isValid ? 1 : 0,
      now
    );

  const lastSuccessAt = outcome.reachable ? now : device.last_success_at;
  const deviceProbeMethod: 'icmp' | 'tcp' | 'none' =
    outcome.probeMethod === 'icmp' || outcome.probeMethod === 'tcp'
      ? outcome.probeMethod
      : device.last_probe_method;

  db.prepare(`
    UPDATE devices
    SET current_status = ?,
        last_response_ms = ?,
        last_packet_loss = ?,
        last_probe_method = ?,
        last_error = ?,
        last_checked_at = ?,
        last_success_at = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    deviceStatus,
    outcome.responseMs,
    outcome.packetLoss,
    deviceProbeMethod,
    outcome.errorMessage,
    now,
    lastSuccessAt,
    now,
    device.id
  );

  // Trigger real alerts strictly derived from this check's actual outcome
  if (status === 'error') {
    insertAlert(db, {
      deviceId: device.id,
      deviceName: device.name,
      userId: device.user_id,
      alertType: 'check_failed',
      severity: 'critical',
      title: 'Monitoring check failed',
      description: `${device.name} (${device.host}): ${outcome.errorMessage || 'Probe error.'}`,
      packetLoss: outcome.packetLoss,
    });
  } else if (status === 'offline' && (!user || user.alert_on_offline === 1)) {
    insertAlert(db, {
      deviceId: device.id,
      deviceName: device.name,
      userId: device.user_id,
      alertType: 'device_offline',
      severity: 'critical',
      title: 'Device offline',
      description: `${device.name} (${device.host}) is unreachable. ${outcome.packetLoss}% packet loss across ${outcome.packetsSent} probe attempts.`,
      packetLoss: outcome.packetLoss,
    });
  } else if (outcome.reachable) {
    // Resolve active offline/check_failed alerts when the host responds again
    db.prepare(
      `UPDATE alerts
       SET status = 'resolved', resolved_at = ?
       WHERE device_id = ? AND alert_type IN ('device_offline', 'check_failed') AND status = 'active'`
    ).run(now, device.id);

    if (prevStatus === 'offline' && (!user || user.alert_on_recovery === 1)) {
      insertAlert(db, {
        deviceId: device.id,
        deviceName: device.name,
        userId: device.user_id,
        alertType: 'device_recovered',
        severity: 'info',
        title: 'Device recovered',
        description: `${device.name} (${device.host}) is reachable again with ${outcome.responseMs ?? '—'} ms response time.`,
        responseMs: outcome.responseMs,
        packetLoss: outcome.packetLoss,
      });
    }

    if (
      outcome.responseMs !== null &&
      outcome.responseMs > device.latency_threshold_ms &&
      (!user || user.alert_on_latency === 1)
    ) {
      insertAlert(db, {
        deviceId: device.id,
        deviceName: device.name,
        userId: device.user_id,
        alertType: 'high_latency',
        severity: 'warning',
        title: 'High latency detected',
        description: `Your network response time is high – ${Math.round(outcome.responseMs)} ms on ${device.name} (${device.host}), exceeding threshold of ${device.latency_threshold_ms} ms.`,
        responseMs: outcome.responseMs,
        packetLoss: outcome.packetLoss,
      });
    } else if (outcome.responseMs !== null && outcome.responseMs <= device.latency_threshold_ms) {
      db.prepare(
        `UPDATE alerts
         SET status = 'resolved', resolved_at = ?
         WHERE device_id = ? AND alert_type = 'high_latency' AND status = 'active'`
      ).run(now, device.id);
    }

    if (outcome.packetLoss > 0 && (!user || user.alert_on_packet_loss === 1)) {
      insertAlert(db, {
        deviceId: device.id,
        deviceName: device.name,
        userId: device.user_id,
        alertType: 'packet_loss',
        severity: outcome.packetLoss >= 50 ? 'critical' : 'warning',
        title: 'Packet loss detected',
        description: `${device.name} (${device.host}) experienced ${outcome.packetLoss}% packet loss (${outcome.packetsReceived}/${outcome.packetsSent} received).`,
        responseMs: outcome.responseMs,
        packetLoss: outcome.packetLoss,
      });
    } else if (outcome.packetLoss === 0) {
      db.prepare(
        `UPDATE alerts
         SET status = 'resolved', resolved_at = ?
         WHERE device_id = ? AND alert_type = 'packet_loss' AND status = 'active'`
      ).run(now, device.id);
    }
  }

  return db
    .prepare('SELECT * FROM monitoring_checks WHERE id = ?')
    .get(Number(insertResult.lastInsertRowid)) as unknown as MonitoringCheckRow;
}

export async function runChecksBatch(
  db: DatabaseSync,
  devices: DeviceRow[]
): Promise<MonitoringCheckRow[]> {
  const results: MonitoringCheckRow[] = [];
  const concurrency = Math.max(1, config.maxConcurrentProbes);
  for (let i = 0; i < devices.length; i += concurrency) {
    const slice = devices.slice(i, i + concurrency);
    const settled = await Promise.all(slice.map((d) => runDeviceCheck(db, d)));
    results.push(...settled);
  }
  return results;
}

export function startMonitoringScheduler(db: DatabaseSync): void {
  if (schedulerTimer) return;

  schedulerTimer = setInterval(async () => {
    if (cycleInProgress) return;
    cycleInProgress = true;
    try {
      const nowMs = Date.now();
      const allDevices = db.prepare('SELECT * FROM devices').all() as unknown as DeviceRow[];
      const dueDevices = allDevices.filter((d) => {
        if (!d.last_checked_at) return true;
        const lastMs = Date.parse(d.last_checked_at);
        if (!Number.isFinite(lastMs)) return true;
        return nowMs - lastMs >= Math.max(15, d.interval_sec) * 1000;
      });
      if (dueDevices.length > 0) {
        await runChecksBatch(db, dueDevices);
      }
      lastSchedulerCycleAt = new Date().toISOString();
    } catch (err) {
      console.error('[monitor scheduler] cycle failed:', err instanceof Error ? err.message : err);
    } finally {
      cycleInProgress = false;
    }
  }, config.schedulerTickMs);

  schedulerTimer.unref?.();
}

export function stopMonitoringScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

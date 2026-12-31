import { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Loader2, Trash2 } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../services/api.ts';
import type { ReportItem } from '../types.ts';
import {
  EmptyState,
  ErrorNotice,
  SuccessNotice,
  formatBytes,
  formatTimestamp,
} from '../components/ui.tsx';

export function ReportsPage() {
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [title, setTitle] = useState('Weekly Network Monitoring Summary');
  const [fromDate, setFromDate] = useState(() =>
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState<'pdf' | 'csv' | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ reports: ReportItem[] }>('/api/reports');
      setReports(res.reports);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const handleGenerate = async (format: 'pdf' | 'csv') => {
    setGenerating(format);
    setError(null);
    setSuccess(null);
    try {
      await apiRequest<{ report: ReportItem }>(`/api/reports/${format}`, {
        method: 'POST',
        body: {
          title: title.trim() || `Network Report (${format.toUpperCase()})`,
          from: fromDate,
          to: toDate,
        },
      });
      setSuccess(`Generated ${format.toUpperCase()} report from stored monitoring records.`);
      await loadReports();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to generate ${format.toUpperCase()} report.`);
    } finally {
      setGenerating(null);
    }
  };

  const handleDownload = async (report: ReportItem) => {
    setDownloadingId(report.id);
    setError(null);
    try {
      await downloadProtectedFile(
        `/api/reports/${report.id}/download`,
        `netwatch_report_${report.id}.${report.format}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiRequest(`/api/reports/${id}`, { method: 'DELETE' });
      setSuccess('Report deleted.');
      await loadReports();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete report.');
    }
  };

  return (
    <div className="space-y-6">
      {error ? <ErrorNotice message={error} onDismiss={() => setError(null)} /> : null}
      {success ? <SuccessNotice message={success} onDismiss={() => setSuccess(null)} /> : null}

      {/* Report builder */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Generate report</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Reports compile real device uptime, latency, packet loss, offline counts, and alert history for your account. Files are stored privately and served only through authenticated endpoints.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-6">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Report title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Period start
            </label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Period end
            </label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={generating !== null}
            onClick={() => handleGenerate('pdf')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white"
          >
            {generating === 'pdf' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
            Generate PDF report
          </button>
          <button
            type="button"
            disabled={generating !== null}
            onClick={() => handleGenerate('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0d192d] hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200"
          >
            {generating === 'csv' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSpreadsheet className="h-3.5 w-3.5" />}
            Generate CSV report
          </button>
        </div>
      </section>

      {/* Saved reports table */}
      {loading && reports.length === 0 ? (
        <div className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] animate-pulse" />
      ) : reports.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" />}
          title="No reports generated yet"
          description="Use the form above to generate a downloadable PDF or CSV monitoring report based on your stored device checks."
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-3">Report</th>
                  <th className="px-4 py-3">Format</th>
                  <th className="px-4 py-3">Period</th>
                  <th className="px-4 py-3 text-right">Devices</th>
                  <th className="px-4 py-3 text-right">Uptime</th>
                  <th className="px-4 py-3 text-right">Size</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {reports.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">
                      {r.title}
                    </td>
                    <td className="px-4 py-3 font-mono uppercase text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {r.format}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {r.periodStart.slice(0, 10)} – {r.periodEnd.slice(0, 10)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {r.deviceCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {r.avgUptime !== null ? `${r.avgUptime}%` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatBytes(r.fileSizeBytes)}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatTimestamp(r.createdAt)}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={downloadingId === r.id}
                          onClick={() => handleDownload(r)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                        >
                          {downloadingId === r.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Download className="h-3 w-3" />
                          )}
                          Download
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(r.id)}
                          className="p-1.5 rounded-md text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/40"
                          aria-label={`Delete report ${r.title}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

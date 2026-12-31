import { useCallback, useEffect, useState } from 'react';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { apiRequest } from '../services/api.ts';
import type { AlertItem } from '../types.ts';
import { EmptyState, ErrorNotice, SeverityText, formatTimestamp } from '../components/ui.tsx';

export function AlertsPage({ refreshKey }: { refreshKey: number }) {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [devices, setDevices] = useState<Array<{ id: number; name: string }>>([]);
  const [severity, setSeverity] = useState('all');
  const [status, setStatus] = useState('all');
  const [deviceId, setDeviceId] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (severity !== 'all') params.set('severity', severity);
      if (status !== 'all') params.set('status', status);
      if (deviceId !== 'all') params.set('deviceId', deviceId);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const res = await apiRequest<{ alerts: AlertItem[]; devices: Array<{ id: number; name: string }> }>(
        `/api/alerts?${params.toString()}`
      );
      setAlerts(res.alerts);
      setDevices(res.devices);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load alerts.');
    } finally {
      setLoading(false);
    }
  }, [severity, status, deviceId, fromDate, toDate]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const updateAlertStatus = async (id: number, next: 'acknowledged' | 'resolved') => {
    try {
      await apiRequest(`/api/alerts/${id}`, {
        method: 'PATCH',
        body: { status: next },
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update alert.');
    }
  };

  return (
    <div className="space-y-5">
      {error ? <ErrorNotice message={error} onDismiss={() => setError(null)} /> : null}

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/70">
          {(['all', 'critical', 'warning', 'info'] as const).map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverity(sev)}
              className={`px-3 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap ${
                severity === sev
                  ? 'bg-white dark:bg-[#0d192d] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {sev}
            </button>
          ))}
        </div>

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Filter by status"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="acknowledged">Acknowledged</option>
          <option value="resolved">Resolved</option>
        </select>

        <select
          value={deviceId}
          onChange={(e) => setDeviceId(e.target.value)}
          aria-label="Filter by device"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="all">All devices</option>
          {devices.map((d) => (
            <option key={d.id} value={String(d.id)}>
              {d.name}
            </option>
          ))}
        </select>

        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          aria-label="From date"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          aria-label="To date"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
        />
      </div>

      {loading && alerts.length === 0 ? (
        <div className="h-48 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] animate-pulse" />
      ) : alerts.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-5 w-5" />}
          title="No alerts recorded"
          description="Alerts are generated strictly from real monitoring events when a host goes offline, experiences packet loss, exceeds your latency threshold, or recovers."
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-3">Severity</th>
                  <th className="px-4 py-3">Alert</th>
                  <th className="px-4 py-3">Device</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Recorded</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {alerts.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
                    <td className="px-5 py-3 whitespace-nowrap">
                      <SeverityText severity={a.severity} />
                    </td>
                    <td className="px-4 py-3 max-w-md">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{a.title}</div>
                      <div className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                        {a.description}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {a.deviceName}
                    </td>
                    <td className="px-4 py-3 capitalize text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {a.status}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatTimestamp(a.createdAt)}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {a.status === 'active' ? (
                          <button
                            type="button"
                            onClick={() => updateAlertStatus(a.id, 'acknowledged')}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Check className="h-3 w-3" />
                            Acknowledge
                          </button>
                        ) : null}
                        {a.status !== 'resolved' ? (
                          <button
                            type="button"
                            onClick={() => updateAlertStatus(a.id, 'resolved')}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                          >
                            <CheckCheck className="h-3 w-3" />
                            Resolve
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Closed</span>
                        )}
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

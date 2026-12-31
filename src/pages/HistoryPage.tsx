import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, History, Search } from 'lucide-react';
import { apiRequest } from '../services/api.ts';
import type { Device, HistoryItem } from '../types.ts';
import { EmptyState, ErrorNotice, StatusText, formatTimestamp } from '../components/ui.tsx';

export function HistoryPage({ refreshKey }: { refreshKey: number }) {
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [search, setSearch] = useState('');
  const [deviceId, setDeviceId] = useState('all');
  const [status, setStatus] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ devices: Device[] }>('/api/devices')
      .then((res) => setDevices(res.devices))
      .catch(() => {});
  }, [refreshKey]);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: '20',
      });
      if (search.trim()) params.set('search', search.trim());
      if (deviceId !== 'all') params.set('deviceId', deviceId);
      if (status !== 'all') params.set('status', status);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);

      const res = await apiRequest<{
        total: number;
        page: number;
        totalPages: number;
        items: HistoryItem[];
      }>(`/api/monitoring/history?${params.toString()}`);

      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load monitoring history.');
    } finally {
      setLoading(false);
    }
  }, [page, search, deviceId, status, fromDate, toDate]);

  useEffect(() => {
    const t = setTimeout(loadHistory, 180);
    return () => clearTimeout(t);
  }, [loadHistory, refreshKey]);

  return (
    <div className="space-y-5">
      {error ? <ErrorNotice message={error} onDismiss={() => setError(null)} /> : null}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder="Search device or host..."
            className="w-56 max-w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] pl-9 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
          />
        </div>

        <select
          value={deviceId}
          onChange={(e) => {
            setPage(1);
            setDeviceId(e.target.value);
          }}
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

        <select
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
          aria-label="Filter by status"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
        >
          <option value="all">All statuses</option>
          <option value="online">Online</option>
          <option value="slow">Slow</option>
          <option value="offline">Offline</option>
          <option value="error">Check failed</option>
        </select>

        <input
          type="date"
          value={fromDate}
          onChange={(e) => {
            setPage(1);
            setFromDate(e.target.value);
          }}
          aria-label="From date"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => {
            setPage(1);
            setToDate(e.target.value);
          }}
          aria-label="To date"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
        />
      </div>

      {loading && items.length === 0 ? (
        <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] animate-pulse" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<History className="h-5 w-5" />}
          title="No monitoring history found"
          description="Every live ICMP or TCP probe is stored in the database. Adjust filters or run a monitoring check to inspect historical records."
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-3">Device</th>
                  <th className="px-4 py-3">Host / IP</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Response</th>
                  <th className="px-4 py-3 text-right">Packet loss</th>
                  <th className="px-4 py-3">Probe</th>
                  <th className="px-5 py-3 text-right">Checked at</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {items.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
                    <td className="px-5 py-2.5 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.deviceName}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {row.host}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <StatusText status={row.status} />
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.responseMs !== null ? `${row.responseMs} ms` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.packetLoss}% ({row.packetsReceived}/{row.packetsSent})
                    </td>
                    <td className="px-4 py-2.5 font-mono uppercase text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {row.probeMethod}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatTimestamp(row.checkedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
            <span className="tabular-nums">
              {total} total records · Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { apiRequest } from '../services/api.ts';
import { EmptyState, ErrorNotice, formatShortTime } from '../components/ui.tsx';

interface AnalyticsPayload {
  range: string;
  from: string;
  to: string;
  timeline: Array<{
    timestamp: string;
    avgLatencyMs: number | null;
    avgJitterMs: number | null;
    packetLoss: number;
    okChecks: number;
    offlineChecks: number;
  }>;
  statusDistribution: Array<{ status: string; cnt: number }>;
  deviceComparison: Array<{
    deviceId: number;
    name: string;
    host: string;
    totalChecks: number;
    uptimePercent: number | null;
    avgLatencyMs: number | null;
    avgPacketLoss: number | null;
  }>;
  devices: Array<{ id: number; name: string; host: string }>;
}

const STATUS_COLORS: Record<string, string> = {
  online: '#16a34a',
  slow: '#d97706',
  offline: '#dc2626',
  error: '#64748b',
};

export function AnalyticsPage({ theme, refreshKey }: { theme: 'dark' | 'light'; refreshKey: number }) {
  const [range, setRange] = useState<'24h' | '7d' | '30d' | 'custom'>('24h');
  const [deviceId, setDeviceId] = useState('all');
  const [fromDate, setFromDate] = useState(() =>
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({ range, deviceId });
    if (range === 'custom') {
      params.set('from', fromDate);
      params.set('to', toDate);
    }
    apiRequest<AnalyticsPayload>(`/api/analytics?${params.toString()}`)
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load analytics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [range, deviceId, fromDate, toDate, refreshKey]);

  const gridColor = theme === 'dark' ? '#1e293b' : '#e2e8f0';
  const tickColor = theme === 'dark' ? '#94a3b8' : '#64748b';
  const tooltipStyle = {
    backgroundColor: theme === 'dark' ? '#0b1628' : '#ffffff',
    border: `1px solid ${gridColor}`,
    borderRadius: '8px',
    fontSize: '12px',
    color: theme === 'dark' ? '#f8fafc' : '#0f172a',
  };

  return (
    <div className="space-y-6">
      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/70">
            {([
              ['24h', 'Last 24h'],
              ['7d', 'Last 7d'],
              ['30d', 'Last 30d'],
              ['custom', 'Custom'],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setRange(val)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                  range === val
                    ? 'bg-white dark:bg-[#0d192d] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {range === 'custom' ? (
            <div className="flex items-center gap-2 text-xs">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d192d] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <span className="text-slate-500">to</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d192d] px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
          ) : null}
        </div>

        <select
          value={deviceId}
          onChange={(e) => setDeviceId(e.target.value)}
          aria-label="Filter by device"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
        >
          <option value="all">All devices</option>
          {data?.devices.map((d) => (
            <option key={d.id} value={String(d.id)}>
              {d.name} ({d.host})
            </option>
          ))}
        </select>
      </div>

      {error ? <ErrorNotice message={error} /> : null}

      {loading && !data ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] animate-pulse" />
          <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] animate-pulse" />
        </div>
      ) : !data || data.timeline.length === 0 ? (
        <EmptyState
          icon={<BarChart3 className="h-5 w-5" />}
          title="No monitoring samples in this range"
          description="Select a wider date range or run monitoring checks on your devices to populate interactive latency, jitter, and packet loss charts."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Response time & Jitter trend */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Response time &amp; jitter trend
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Average RTT and jitter (mdev) over time
            </p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data.timeline} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="timestamp" tickFormatter={formatShortTime} tick={{ fill: tickColor, fontSize: 11 }} axisLine={{ stroke: gridColor }} tickLine={false} />
                  <YAxis unit="ms" tick={{ fill: tickColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} labelFormatter={(l) => String(l)} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Line type="monotone" dataKey="avgLatencyMs" name="Latency (ms)" stroke="#2563eb" strokeWidth={2} dot={false} connectNulls />
                  <Line type="monotone" dataKey="avgJitterMs" name="Jitter (ms)" stroke="#0ea5e9" strokeWidth={1.75} strokeDasharray="4 3" dot={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Packet loss trend */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Packet loss trend</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Percentage of lost ICMP/TCP probe packets
            </p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.timeline} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="timestamp" tickFormatter={formatShortTime} tick={{ fill: tickColor, fontSize: 11 }} axisLine={{ stroke: gridColor }} tickLine={false} />
                  <YAxis domain={[0, 100]} unit="%" tick={{ fill: tickColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${v}%`, 'Packet loss']} />
                  <Area type="monotone" dataKey="packetLoss" stroke="#d97706" fill="#d97706" fillOpacity={0.18} strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Status distribution */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Check status distribution</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Online, slow, offline, and error counts across selected window
            </p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={data.statusDistribution}
                    dataKey="cnt"
                    nameKey="status"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={90}
                    paddingAngle={2}
                  >
                    {data.statusDistribution.map((entry) => (
                      <Cell key={entry.status} fill={STATUS_COLORS[entry.status] || '#64748b'} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Device latency & uptime comparison */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Average latency by device
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              Cross-device comparison in milliseconds
            </p>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.deviceComparison.filter((d) => d.avgLatencyMs !== null)}
                  margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: tickColor, fontSize: 11 }} axisLine={{ stroke: gridColor }} tickLine={false} />
                  <YAxis unit="ms" tick={{ fill: tickColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => [`${v} ms`, 'Avg latency']} />
                  <Bar dataKey="avgLatencyMs" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

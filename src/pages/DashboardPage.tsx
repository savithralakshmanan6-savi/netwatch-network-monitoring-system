import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Loader2, Plus, RefreshCw, Server } from 'lucide-react';
import type { DashboardResponse, PageKey } from '../types.ts';
import {
  EmptyState,
  ErrorNotice,
  MetricTile,
  SeverityText,
  StatusText,
  formatRelative,
  formatShortTime,
  formatTimestamp,
} from '../components/ui.tsx';

interface DashboardPageProps {
  data: DashboardResponse | null;
  loading: boolean;
  error: string | null;
  theme: 'dark' | 'light';
  onNavigate: (page: PageKey) => void;
  onQuickAdd: () => void;
  quickAdding: boolean;
  onRunCheck: () => void;
  checkingNow: boolean;
}

export function DashboardPage({
  data,
  loading,
  error,
  theme,
  onNavigate,
  onQuickAdd,
  quickAdding,
  onRunCheck,
  checkingNow,
}: DashboardPageProps) {
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] animate-pulse"
            />
          ))}
        </div>
        <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] animate-pulse" />
      </div>
    );
  }

  if (error) {
    return <ErrorNotice message={error} />;
  }

  if (!data) {
    return null;
  }

  const { metrics, scheduler, devices, recentAlerts, performanceSeries } = data;
  const chartGrid = theme === 'dark' ? '#1e293b' : '#e2e8f0';
  const chartTick = theme === 'dark' ? '#94a3b8' : '#64748b';

  const healthTone =
    metrics.networkHealth === 'Healthy'
      ? 'green'
      : metrics.networkHealth === 'Warning'
        ? 'amber'
        : metrics.networkHealth === 'Critical'
          ? 'red'
          : 'neutral';

  if (devices.length === 0) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <MetricTile label="Total devices" value="0" subtext="No hosts registered" />
          <MetricTile label="Online devices" value="0" tone="green" />
          <MetricTile label="Offline devices" value="0" tone="red" />
          <MetricTile label="Slow devices" value="0" tone="amber" />
        </div>

        <EmptyState
          icon={<Server className="h-5 w-5" />}
          title="No network devices configured yet"
          description="Add a public IP address or hostname you are authorized to monitor. NetWatch runs live server-side ICMP ping probes (with TCP fallback when ICMP is restricted) and records real latency, packet loss, and uptime metrics."
          action={
            <>
              <button
                type="button"
                onClick={() => onNavigate('devices')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-medium text-white whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Add device
              </button>
              <button
                type="button"
                onClick={onQuickAdd}
                disabled={quickAdding}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0d192d] hover:bg-slate-100 dark:hover:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap disabled:opacity-60"
              >
                {quickAdding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                {quickAdding ? 'Probing public hosts...' : 'Add & probe public DNS hosts'}
              </button>
            </>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Monitoring cadence bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0d192d] px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-slate-900 dark:text-slate-100">
            Monitoring active
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Last check:{' '}
            <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
              {metrics.lastCheckedAt ? formatRelative(metrics.lastCheckedAt) : 'Pending first probe'}
            </span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Scheduler scans due devices every {scheduler.tickIntervalSec}s; dashboard refreshes every 20s
          </span>
        </div>
        {metrics.lastCheckedAt ? (
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {formatTimestamp(metrics.lastCheckedAt)}
          </span>
        ) : null}
      </div>

      {/* 8 Required KPI metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricTile
          label="Total devices"
          value={String(metrics.totalDevices)}
          subtext={metrics.pendingDevices > 0 ? `${metrics.pendingDevices} pending check` : 'Registered hosts'}
        />
        <MetricTile
          label="Online devices"
          value={String(metrics.onlineDevices)}
          tone="green"
          subtext="Within latency threshold"
        />
        <MetricTile
          label="Offline devices"
          value={String(metrics.offlineDevices)}
          tone={metrics.offlineDevices > 0 ? 'red' : 'neutral'}
          subtext="Unreachable hosts"
        />
        <MetricTile
          label="Slow devices"
          value={String(metrics.slowDevices)}
          tone={metrics.slowDevices > 0 ? 'amber' : 'neutral'}
          subtext="High latency or loss"
        />
        <MetricTile
          label="Network uptime (24h)"
          value={metrics.overallUptime !== null ? `${metrics.overallUptime}%` : 'No data'}
          tone={
            metrics.overallUptime === null
              ? 'neutral'
              : metrics.overallUptime >= 99
                ? 'green'
                : metrics.overallUptime >= 90
                  ? 'amber'
                  : 'red'
          }
          subtext="Valid successful checks"
        />
        <MetricTile
          label="Average response"
          value={metrics.avgResponseMs !== null ? `${metrics.avgResponseMs} ms` : 'No data'}
          tone="blue"
          subtext="Mean RTT (last 24h)"
        />
        <MetricTile
          label="Packet loss (24h)"
          value={metrics.packetLoss !== null ? `${metrics.packetLoss}%` : 'No data'}
          tone={
            metrics.packetLoss === null
              ? 'neutral'
              : metrics.packetLoss === 0
                ? 'green'
                : metrics.packetLoss >= 20
                  ? 'red'
                  : 'amber'
          }
          subtext="Actual probe loss average"
        />
        <MetricTile
          label="Network health"
          value={metrics.networkHealth}
          tone={healthTone}
          subtext="Derived from live probes"
        />
      </div>

      {/* Main performance chart + Recent alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <section className="xl:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0d192d] p-5 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Response time overview (24h)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Average round-trip latency across valid checks in milliseconds
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Open analytics
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {performanceSeries.length === 0 ? (
            <div className="flex-1 min-h-[240px] flex flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg p-6">
              <p>No monitoring samples recorded in the last 24 hours yet.</p>
              <button
                type="button"
                onClick={onRunCheck}
                disabled={checkingNow}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingNow ? 'animate-spin' : ''}`} />
                Run first check now
              </button>
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={performanceSeries} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="latencyGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} vertical={false} />
                  <XAxis
                    dataKey="timestamp"
                    tickFormatter={formatShortTime}
                    tick={{ fill: chartTick, fontSize: 11 }}
                    axisLine={{ stroke: chartGrid }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: chartTick, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    unit="ms"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: theme === 'dark' ? '#0b1628' : '#ffffff',
                      border: `1px solid ${chartGrid}`,
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: theme === 'dark' ? '#f8fafc' : '#0f172a',
                    }}
                    formatter={(val) => [val !== null && val !== undefined ? `${val} ms` : 'N/A', 'Avg latency']}
                    labelFormatter={(label) => formatShortTime(String(label))}
                  />
                  <Area
                    type="monotone"
                    dataKey="avgLatencyMs"
                    stroke="#2563eb"
                    strokeWidth={2}
                    fill="url(#latencyGrad)"
                    connectNulls
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0d192d] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Recent alerts</h2>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              View all
            </button>
          </div>

          {recentAlerts.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 py-8">
              No monitoring alerts recorded. Alerts appear only when real checks detect downtime, packet loss, or high latency.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {recentAlerts.map((alert) => (
                <li key={alert.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <SeverityText severity={alert.severity} />
                    <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatRelative(alert.createdAt)}
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-900 dark:text-slate-100">
                    {alert.title} · {alert.deviceName}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                    {alert.description}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Device summary table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0d192d] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Device status summary</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">Latest probe results per monitored host</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('devices')}
            className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            Manage devices
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/80 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="px-5 py-3">Device</th>
                <th className="px-4 py-3">Host / IP</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Response</th>
                <th className="px-4 py-3 text-right">Packet loss</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-5 py-3 text-right">Last checked</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {devices.map((device) => (
                <tr key={device.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
                  <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {device.name}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {device.host}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <StatusText status={device.currentStatus} />
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {device.lastResponseMs !== null ? `${device.lastResponseMs} ms` : '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {device.lastPacketLoss !== null ? `${device.lastPacketLoss}%` : '—'}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap uppercase">
                    {device.lastProbeMethod === 'none' ? '—' : device.lastProbeMethod}
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {device.lastCheckedAt ? formatRelative(device.lastCheckedAt) : 'Pending'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

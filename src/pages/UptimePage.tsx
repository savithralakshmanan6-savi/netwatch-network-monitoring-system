import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity } from 'lucide-react';
import { apiRequest } from '../services/api.ts';
import type { UptimeDevice } from '../types.ts';
import { EmptyState, ErrorNotice, StatusText, formatRelative, formatTimestamp } from '../components/ui.tsx';

interface UptimeResponse {
  formula: string;
  note: string;
  devices: UptimeDevice[];
}

function UptimeBar({ label, value }: { label: string; value: number | null }) {
  const color =
    value === null
      ? 'bg-slate-300 dark:bg-slate-700'
      : value >= 99
        ? 'bg-emerald-500'
        : value >= 90
          ? 'bg-amber-500'
          : 'bg-red-500';

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-slate-500 dark:text-slate-400">{label}</span>
        <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
          {value !== null ? `${value}%` : 'No data'}
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
        <div
          className={`h-full rounded-full ${color}`}
          style={{ width: `${value !== null ? Math.max(0, Math.min(100, value)) : 0}%` }}
        />
      </div>
    </div>
  );
}

export function UptimePage({ theme, refreshKey }: { theme: 'dark' | 'light'; refreshKey: number }) {
  const [data, setData] = useState<UptimeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<UptimeResponse>('/api/uptime')
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load uptime metrics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  if (loading && !data) {
    return <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] animate-pulse" />;
  }

  if (error) return <ErrorNotice message={error} />;
  if (!data || data.devices.length === 0) {
    return (
      <EmptyState
        icon={<Activity className="h-5 w-5" />}
        title="No uptime records yet"
        description="Register devices and run monitoring checks to calculate daily, weekly, and monthly uptime percentages from real probes."
      />
    );
  }

  const chartData = data.devices
    .filter((d) => d.overallUptime !== null)
    .map((d) => ({
      name: d.name.length > 16 ? d.name.slice(0, 16) + '…' : d.name,
      uptime: d.overallUptime,
    }));

  const gridColor = theme === 'dark' ? '#1e293b' : '#e2e8f0';
  const tickColor = theme === 'dark' ? '#94a3b8' : '#64748b';

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-5 py-4 text-xs">
        <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
          {data.formula}
        </div>
        <p className="mt-1 text-slate-600 dark:text-slate-400">{data.note}</p>
      </div>

      {chartData.length > 0 ? (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
            Overall device uptime comparison
          </h2>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis dataKey="name" tick={{ fill: tickColor, fontSize: 11 }} axisLine={{ stroke: gridColor }} tickLine={false} />
                <YAxis domain={[0, 100]} unit="%" tick={{ fill: tickColor, fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: theme === 'dark' ? '#0b1628' : '#ffffff',
                    border: `1px solid ${gridColor}`,
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                  formatter={(v) => [`${v}%`, 'Uptime']}
                />
                <Bar dataKey="uptime" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={52} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {data.devices.map((dev) => (
          <section
            key={dev.deviceId}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">{dev.name}</h3>
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                  {dev.host} · {dev.validChecks} valid checks
                  {dev.invalidChecks > 0 ? ` · ${dev.invalidChecks} excluded errors` : ''}
                </div>
              </div>
              <StatusText status={dev.currentStatus} />
            </div>

            <div className="space-y-2.5">
              <UptimeBar label="Daily (24 hours)" value={dev.dailyUptime} />
              <UptimeBar label="Weekly (7 days)" value={dev.weeklyUptime} />
              <UptimeBar label="Monthly (30 days)" value={dev.monthlyUptime} />
            </div>

            <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>Last checked: {dev.lastCheckedAt ? formatRelative(dev.lastCheckedAt) : 'Never'}</span>
              <span>Downtime events: {dev.downtimeEvents.length}</span>
            </div>

            {dev.downtimeEvents.length > 0 ? (
              <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">Recent downtime events</div>
                {dev.downtimeEvents.slice(0, 3).map((ev) => (
                  <div key={ev.id} className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <span className="truncate">{ev.errorMessage || `${ev.packetLoss}% packet loss`}</span>
                    <span className="font-mono tabular-nums whitespace-nowrap text-[11px]">
                      {formatTimestamp(ev.checkedAt)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        ))}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { apiRequest } from '../services/api.ts';
import type { AdminUserItem, SecurityLogItem } from '../types.ts';
import {
  ErrorNotice,
  MetricTile,
  SeverityText,
  SuccessNotice,
  formatTimestamp,
} from '../components/ui.tsx';

interface AdminOverview {
  totalUsers: number;
  totalDevices: number;
  totalChecks: number;
  activeAlerts: number;
  failedLogins24h: number;
}

export function AdminPage({ currentUserId }: { currentUserId: number }) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [logs, setLogs] = useState<SecurityLogItem[]>([]);
  const [severityFilter, setSeverityFilter] = useState<'all' | 'info' | 'warning' | 'critical'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, us, lg] = await Promise.all([
        apiRequest<AdminOverview>('/api/admin/overview'),
        apiRequest<{ users: AdminUserItem[] }>('/api/admin/users'),
        apiRequest<{ logs: SecurityLogItem[] }>(
          `/api/admin/security-logs${severityFilter !== 'all' ? `?severity=${severityFilter}` : ''}`
        ),
      ]);
      setOverview(ov);
      setUsers(us.users);
      setLogs(lg.logs);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load administration panel.');
    } finally {
      setLoading(false);
    }
  }, [severityFilter]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleRoleToggle = async (target: AdminUserItem) => {
    const nextRole = target.role === 'admin' ? 'user' : 'admin';
    setError(null);
    setSuccess(null);
    try {
      await apiRequest(`/api/admin/users/${target.id}/role`, {
        method: 'PATCH',
        body: { role: nextRole },
      });
      setSuccess(`Updated ${target.email} role to ${nextRole}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    }
  };

  if (error && !overview) {
    return (
      <div className="space-y-4">
        <ErrorNotice message={error} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error ? <ErrorNotice message={error} onDismiss={() => setError(null)} /> : null}
      {success ? <SuccessNotice message={success} onDismiss={() => setSuccess(null)} /> : null}

      {overview ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <MetricTile label="Registered users" value={String(overview.totalUsers)} />
          <MetricTile label="Total devices" value={String(overview.totalDevices)} />
          <MetricTile label="Monitoring checks" value={String(overview.totalChecks)} />
          <MetricTile
            label="Active alerts"
            value={String(overview.activeAlerts)}
            tone={overview.activeAlerts > 0 ? 'amber' : 'green'}
          />
          <MetricTile
            label="Failed logins (24h)"
            value={String(overview.failedLogins24h)}
            tone={overview.failedLogins24h > 0 ? 'red' : 'neutral'}
          />
        </div>
      ) : null}

      {/* Users table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Authorized accounts</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage role assignments across the platform. The last administrator account cannot be demoted.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="px-5 py-3">Name</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3 text-right">Devices</th>
                <th className="px-4 py-3">Joined</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
                  <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {u.name} {u.id === currentUserId ? '(You)' : ''}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {u.email}
                  </td>
                  <td className="px-4 py-3 capitalize font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    {u.role}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {u.deviceCount}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {formatTimestamp(u.createdAt)}
                  </td>
                  <td className="px-5 py-3 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleRoleToggle(u)}
                      className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {u.role === 'admin' ? 'Set as user' : 'Promote to admin'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Security event logs */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Security event logs
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Audit trail for logins, failed attempts, password changes, role updates, and denied access requests
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/70">
            {(['all', 'info', 'warning', 'critical'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverityFilter(sev)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize ${
                  severityFilter === sev
                    ? 'bg-white dark:bg-[#0d192d] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {sev}
              </button>
            ))}
          </div>
        </div>

        {loading && logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading security logs...</div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No security events match this filter.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-3">Severity</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Account / Attempt</th>
                  <th className="px-4 py-3">Details</th>
                  <th className="px-4 py-3">IP</th>
                  <th className="px-5 py-3 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
                    <td className="px-5 py-2.5 whitespace-nowrap">
                      <SeverityText severity={log.severity} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {log.eventType}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {log.emailAttempt || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-400 max-w-sm">
                      {log.details}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {log.ipAddress}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatTimestamp(log.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

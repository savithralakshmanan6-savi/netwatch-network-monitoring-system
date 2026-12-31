import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Eye, Loader2, Pencil, Plus, RefreshCw, Search, Server, Trash2, X } from 'lucide-react';
import { apiRequest } from '../services/api.ts';
import type { Device, HistoryItem } from '../types.ts';
import {
  EmptyState,
  ErrorNotice,
  StatusText,
  SuccessNotice,
  formatRelative,
  formatTimestamp,
} from '../components/ui.tsx';

interface DevicesPageProps {
  defaultIntervalSec: number;
  defaultThresholdMs: number;
  onChanged: () => void;
}

export function DevicesPage({ defaultIntervalSec, defaultThresholdMs, onChanged }: DevicesPageProps) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'slow' | 'offline'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [formName, setFormName] = useState('');
  const [formHost, setFormHost] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formInterval, setFormInterval] = useState(defaultIntervalSec);
  const [formThreshold, setFormThreshold] = useState(defaultThresholdMs);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [checkingId, setCheckingId] = useState<number | null>(null);
  const [quickAdding, setQuickAdding] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Device | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [detailDevice, setDetailDevice] = useState<Device | null>(null);
  const [detailChecks, setDetailChecks] = useState<Omit<HistoryItem, 'deviceId' | 'deviceName' | 'host'>[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadDevices = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const res = await apiRequest<{ devices: Device[] }>(`/api/devices?${params.toString()}`);
      setDevices(res.devices);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load devices.');
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(loadDevices, 180);
    return () => clearTimeout(timer);
  }, [loadDevices]);

  const openAddModal = () => {
    setEditingDevice(null);
    setFormName('');
    setFormHost('');
    setFormDesc('');
    setFormInterval(defaultIntervalSec);
    setFormThreshold(defaultThresholdMs);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (d: Device) => {
    setEditingDevice(d);
    setFormName(d.name);
    setFormHost(d.host);
    setFormDesc(d.description);
    setFormInterval(d.intervalSec);
    setFormThreshold(d.latencyThresholdMs);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (formName.trim().length < 2) {
      setFormError('Device name must be at least 2 characters.');
      return;
    }
    if (!formHost.trim()) {
      setFormError('Enter a valid public IP address or hostname.');
      return;
    }
    setSaving(true);
    try {
      if (editingDevice) {
        await apiRequest(`/api/devices/${editingDevice.id}`, {
          method: 'PUT',
          body: {
            name: formName.trim(),
            host: formHost.trim(),
            description: formDesc.trim(),
            intervalSec: Number(formInterval),
            latencyThresholdMs: Number(formThreshold),
          },
        });
        setSuccess(`Updated ${formName.trim()}.`);
      } else {
        await apiRequest('/api/devices', {
          method: 'POST',
          body: {
            name: formName.trim(),
            host: formHost.trim(),
            description: formDesc.trim(),
            intervalSec: Number(formInterval),
            latencyThresholdMs: Number(formThreshold),
          },
        });
        setSuccess(`Added ${formName.trim()} and completed initial monitoring check.`);
      }
      setModalOpen(false);
      await loadDevices();
      onChanged();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save device.');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckOne = async (device: Device) => {
    setCheckingId(device.id);
    setError(null);
    try {
      await apiRequest('/api/monitoring/check', {
        method: 'POST',
        body: { deviceId: device.id },
      });
      setSuccess(`Completed live monitoring probe for ${device.name}.`);
      await loadDevices();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Probe failed.');
    } finally {
      setCheckingId(null);
    }
  };

  const handleQuickAdd = async () => {
    setQuickAdding(true);
    setError(null);
    try {
      const res = await apiRequest<{ addedCount: number }>('/api/devices/quick-add', {
        method: 'POST',
      });
      setSuccess(
        res.addedCount > 0
          ? `Added and probed ${res.addedCount} public DNS hosts.`
          : 'Public DNS starter hosts are already registered.'
      );
      await loadDevices();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add starter hosts.');
    } finally {
      setQuickAdding(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/devices/${deleteTarget.id}`, { method: 'DELETE' });
      setSuccess(`Deleted ${deleteTarget.name}.`);
      setDeleteTarget(null);
      await loadDevices();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete device.');
    } finally {
      setDeleting(false);
    }
  };

  const openDetails = async (device: Device) => {
    setDetailDevice(device);
    setDetailLoading(true);
    try {
      const res = await apiRequest<{
        device: Device;
        recentChecks: Omit<HistoryItem, 'deviceId' | 'deviceName' | 'host'>[];
      }>(`/api/devices/${device.id}`);
      setDetailDevice(res.device);
      setDetailChecks(res.recentChecks);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load device details.');
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      {error ? <ErrorNotice message={error} onDismiss={() => setError(null)} /> : null}
      {success ? <SuccessNotice message={success} onDismiss={() => setSuccess(null)} /> : null}

      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, host, or description..."
              className="w-64 max-w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] pl-9 pr-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
            />
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800/70">
            {(['all', 'online', 'slow', 'offline'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-white dark:bg-[#0d192d] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleQuickAdd}
            disabled={quickAdding}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0d192d] hover:bg-slate-100 dark:hover:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap disabled:opacity-60"
          >
            {quickAdding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Server className="h-3.5 w-3.5" />}
            Quick-add public DNS
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add device
          </button>
        </div>
      </div>

      {/* Table or Empty */}
      {loading && devices.length === 0 ? (
        <div className="h-56 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] animate-pulse" />
      ) : devices.length === 0 ? (
        <EmptyState
          icon={<Server className="h-5 w-5" />}
          title="No matching devices"
          description={
            search || statusFilter !== 'all'
              ? 'No devices match your active search or status filter.'
              : 'Add a public host or IP address you are authorized to monitor. Loopback, RFC1918 private, and cloud metadata addresses are blocked server-side.'
          }
          action={
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 px-4 py-2 text-xs font-medium text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Add first device
            </button>
          }
        />
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0d192d] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800/80 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="px-5 py-3">Device</th>
                  <th className="px-4 py-3">Host / IP</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Response</th>
                  <th className="px-4 py-3 text-right">Loss</th>
                  <th className="px-4 py-3 text-right">Interval / Limit</th>
                  <th className="px-4 py-3">Last checked</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
                {devices.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/35">
                    <td className="px-5 py-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{d.name}</div>
                      {d.description ? (
                        <div className="text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                          {d.description}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {d.host}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <StatusText status={d.currentStatus} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {d.lastResponseMs !== null ? `${d.lastResponseMs} ms` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {d.lastPacketLoss !== null ? `${d.lastPacketLoss}%` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {d.intervalSec}s / {d.latencyThresholdMs}ms
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {d.lastCheckedAt ? formatRelative(d.lastCheckedAt) : 'Pending'}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCheckOne(d)}
                          disabled={checkingId === d.id}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 dark:hover:text-blue-400 disabled:opacity-50"
                          title="Run check now"
                          aria-label={`Check ${d.name} now`}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${checkingId === d.id ? 'animate-spin' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => openDetails(d)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:text-slate-100 dark:hover:bg-slate-800"
                          title="View details"
                          aria-label={`View details for ${d.name}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(d)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:text-slate-100 dark:hover:bg-slate-800"
                          title="Edit device"
                          aria-label={`Edit ${d.name}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(d)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-950/40"
                          title="Delete device"
                          aria-label={`Delete ${d.name}`}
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

      {/* Add / Edit modal */}
      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {editingDevice ? 'Edit device' : 'Add monitored device'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              {formError ? <ErrorNotice message={formError} /> : null}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Device name
                </label>
                <input
                  type="text"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Primary DNS Resolver"
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Public IP address or hostname
                </label>
                <input
                  type="text"
                  value={formHost}
                  onChange={(e) => setFormHost(e.target.value)}
                  placeholder="1.1.1.1 or cloudflare.com"
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
                />
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Authorized public targets only. Loopback, RFC1918 private, and metadata addresses are rejected.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Description (optional)
                </label>
                <input
                  type="text"
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="External connectivity check"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Interval (seconds)
                  </label>
                  <input
                    type="number"
                    min={15}
                    max={3600}
                    value={formInterval}
                    onChange={(e) => setFormInterval(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Latency threshold (ms)
                  </label>
                  <input
                    type="number"
                    min={10}
                    max={10000}
                    value={formThreshold}
                    onChange={(e) => setFormThreshold(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/40"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {editingDevice ? 'Save changes' : 'Add & probe now'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Delete confirmation modal */}
      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-6 shadow-xl">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Delete device?</h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Remove <span className="font-medium text-slate-900 dark:text-white">{deleteTarget.name}</span> ({deleteTarget.host}) and all stored monitoring history for this host.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteConfirm}
                disabled={deleting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white"
              >
                {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Delete
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Device details drawer */}
      {detailDevice ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60">
          <div className="w-full max-w-lg h-full bg-white dark:bg-[#0d192d] border-l border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">{detailDevice.name}</h2>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400">{detailDevice.host}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailDevice(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="Close details"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              <div className="grid grid-cols-2 gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Current status</span>
                  <div className="mt-1"><StatusText status={detailDevice.currentStatus} /></div>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Probe method</span>
                  <div className="mt-1 font-mono uppercase text-slate-900 dark:text-slate-100">
                    {detailDevice.lastProbeMethod === 'none' ? 'Not checked yet' : detailDevice.lastProbeMethod}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Last successful check</span>
                  <div className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                    {formatTimestamp(detailDevice.lastSuccessAt)}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Threshold / Interval</span>
                  <div className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                    {detailDevice.latencyThresholdMs} ms · every {detailDevice.intervalSec}s
                  </div>
                </div>
              </div>

              {detailDevice.lastError ? (
                <ErrorNotice message={`Latest probe error: ${detailDevice.lastError}`} />
              ) : null}

              <div>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white mb-3">
                  Recent probe results
                </h3>
                {detailLoading ? (
                  <div className="py-6 text-center text-slate-500">Loading probe history...</div>
                ) : detailChecks.length === 0 ? (
                  <div className="py-6 text-center text-slate-500">No monitoring checks recorded yet.</div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-b border-slate-200 dark:border-slate-800">
                    {detailChecks.map((c) => (
                      <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <StatusText status={c.status} />
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                            {formatTimestamp(c.checkedAt)}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-slate-900 dark:text-slate-100">
                            {c.responseMs !== null ? `${c.responseMs} ms` : '—'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {c.packetLoss}% loss · {c.probeMethod.toUpperCase()}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

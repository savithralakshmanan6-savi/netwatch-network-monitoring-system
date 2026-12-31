import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, LogOut, Moon, Sun } from 'lucide-react';
import { apiRequest } from '../services/api.ts';
import type { User } from '../types.ts';
import { ErrorNotice, SuccessNotice } from '../components/ui.tsx';

interface SettingsPageProps {
  user: User;
  smtpConfigured: boolean;
  onUserUpdated: (user: User) => void;
  onThemeChange: (theme: 'dark' | 'light') => void;
  onLogout: () => void;
}

export function SettingsPage({
  user,
  smtpConfigured,
  onUserUpdated,
  onThemeChange,
  onLogout,
}: SettingsPageProps) {
  const [name, setName] = useState(user.name);
  const [intervalSec, setIntervalSec] = useState(user.defaultIntervalSec);
  const [thresholdMs, setThresholdMs] = useState(user.defaultLatencyThresholdMs);
  const [alertOffline, setAlertOffline] = useState(user.alertOnOffline);
  const [alertLatency, setAlertLatency] = useState(user.alertOnLatency);
  const [alertLoss, setAlertLoss] = useState(user.alertOnPacketLoss);
  const [alertRecovery, setAlertRecovery] = useState(user.alertOnRecovery);
  const [saving, setSaving] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
  const [settingsErr, setSettingsErr] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSettingsErr(null);
    setSettingsMsg(null);
    setSaving(true);
    try {
      const res = await apiRequest<{ user: User }>('/api/settings', {
        method: 'PUT',
        body: {
          name: name.trim(),
          defaultIntervalSec: Number(intervalSec),
          defaultLatencyThresholdMs: Number(thresholdMs),
          alertOnOffline: alertOffline,
          alertOnLatency: alertLatency,
          alertOnPacketLoss: alertLoss,
          alertOnRecovery: alertRecovery,
        },
      });
      onUserUpdated(res.user);
      setSettingsMsg('Account and monitoring settings saved.');
    } catch (err) {
      setSettingsErr(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setPwErr(null);
    setPwMsg(null);
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setPwErr('New password must be at least 8 characters and contain letters and numbers.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwErr('New passwords do not match.');
      return;
    }
    setPwSaving(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/password', {
        method: 'PUT',
        body: { currentPassword, newPassword },
      });
      setPwMsg(res.message || 'Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setPwErr(err instanceof Error ? err.message : 'Failed to change password.');
    } finally {
      setPwSaving(false);
    }
  };

  const handleThemePick = async (next: 'dark' | 'light') => {
    onThemeChange(next);
    try {
      const res = await apiRequest<{ user: User }>('/api/settings', {
        method: 'PUT',
        body: { theme: next },
      });
      onUserUpdated(res.user);
    } catch {
      // Keep local selection even if persistence fails transiently
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Account & monitoring defaults */}
      <form
        onSubmit={handleSaveSettings}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-6 space-y-5"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Account &amp; monitoring preferences
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Signed in as <span className="font-mono">{user.email}</span> · Role:{' '}
              <span className="capitalize font-medium text-slate-700 dark:text-slate-300">{user.role}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>

        {settingsErr ? <ErrorNotice message={settingsErr} /> : null}
        {settingsMsg ? <SuccessNotice message={settingsMsg} /> : null}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Display name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Email address (read-only)
            </label>
            <input
              type="email"
              value={user.email}
              disabled
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900/60 px-3 py-2 text-sm font-mono text-slate-500 dark:text-slate-400 cursor-not-allowed"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Default check interval (seconds)
            </label>
            <input
              type="number"
              min={15}
              max={3600}
              value={intervalSec}
              onChange={(e) => setIntervalSec(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Default latency alert threshold (ms)
            </label>
            <input
              type="number"
              min={10}
              max={10000}
              value={thresholdMs}
              onChange={(e) => setThresholdMs(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="pt-2 space-y-2.5">
          <div className="text-xs font-semibold text-slate-900 dark:text-white">Alert preferences</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-700 dark:text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={alertOffline}
                onChange={(e) => setAlertOffline(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              Alert when a device goes offline
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={alertLatency}
                onChange={(e) => setAlertLatency(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              Alert on high latency threshold breach
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={alertLoss}
                onChange={(e) => setAlertLoss(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              Alert on packet loss detection
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={alertRecovery}
                onChange={(e) => setAlertRecovery(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
              Record device recovery notifications
            </label>
          </div>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-4 py-2 text-xs font-medium text-white"
          >
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Save preferences
          </button>
        </div>
      </form>

      {/* Appearance */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-6">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Appearance</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Choose light or dark mode. Your preference is saved to your account.
        </p>
        <div className="mt-4 inline-flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleThemePick('dark')}
            className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-medium ${
              user.theme === 'dark'
                ? 'border-blue-600 bg-blue-600/10 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
            Dark mode
          </button>
          <button
            type="button"
            onClick={() => handleThemePick('light')}
            className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-medium ${
              user.theme === 'light'
                ? 'border-blue-600 bg-blue-600/10 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
            Light mode
          </button>
        </div>
      </section>

      {/* Change password */}
      <form
        onSubmit={handlePasswordChange}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] p-6 space-y-4"
      >
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Change password</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Changing your password revokes all other active sessions for your account.
            {!smtpConfigured ? ' Password reset emails require SMTP environment configuration.' : ''}
          </p>
        </div>

        {pwErr ? <ErrorNotice message={pwErr} /> : null}
        {pwMsg ? <SuccessNotice message={pwMsg} /> : null}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="relative">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Current password
            </label>
            <input
              type={showPw ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              autoComplete="current-password"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] pl-3 pr-9 py-2 text-sm text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => setShowPw((p) => !p)}
              className="absolute right-2.5 top-[30px] text-slate-500 hover:text-slate-700 dark:text-slate-400"
              aria-label={showPw ? 'Hide passwords' : 'Show passwords'}
            >
              {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              New password
            </label>
            <input
              type={showPw ? 'text' : 'password'}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              autoComplete="new-password"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Confirm new password
            </label>
            <input
              type={showPw ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              autoComplete="new-password"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={pwSaving}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-60 px-4 py-2 text-xs font-medium"
          >
            {pwSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Update password
          </button>
        </div>
      </form>
    </div>
  );
}

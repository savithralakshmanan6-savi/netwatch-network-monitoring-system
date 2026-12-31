import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Layout } from './components/Layout.tsx';
import { apiRequest, setCsrfToken, setUnauthorizedHandler } from './services/api.ts';
import type { DashboardResponse, PageKey, User } from './types.ts';

const AdminPage = lazy(() => import('./pages/AdminPage.tsx').then((m) => ({ default: m.AdminPage })));
const AlertsPage = lazy(() => import('./pages/AlertsPage.tsx').then((m) => ({ default: m.AlertsPage })));
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage.tsx').then((m) => ({ default: m.AnalyticsPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage.tsx').then((m) => ({ default: m.DashboardPage })));
const DevicesPage = lazy(() => import('./pages/DevicesPage.tsx').then((m) => ({ default: m.DevicesPage })));
const HistoryPage = lazy(() => import('./pages/HistoryPage.tsx').then((m) => ({ default: m.HistoryPage })));
const ReportsPage = lazy(() => import('./pages/ReportsPage.tsx').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage.tsx').then((m) => ({ default: m.SettingsPage })));
const UptimePage = lazy(() => import('./pages/UptimePage.tsx').then((m) => ({ default: m.UptimePage })));

const PAGE_META: Record<PageKey, { title: string; subtitle: string }> = {
  dashboard: {
    title: 'Dashboard',
    subtitle: 'Live connectivity, latency, packet loss, and alert summary',
  },
  devices: {
    title: 'Devices',
    subtitle: 'Add, validate, inspect, and probe authorized hosts',
  },
  uptime: {
    title: 'Device uptime',
    subtitle: 'Daily, weekly, and monthly availability derived from valid checks',
  },
  analytics: {
    title: 'Network analytics',
    subtitle: 'Interactive response time, jitter, packet loss, and status trends',
  },
  alerts: {
    title: 'Alerts & notifications',
    subtitle: 'High latency, offline, packet loss, and recovery events',
  },
  history: {
    title: 'Network history',
    subtitle: 'Searchable archive of stored monitoring probes',
  },
  reports: {
    title: 'Reports',
    subtitle: 'Generate and download private PDF and CSV summaries',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Profile, monitoring thresholds, alert preferences, and security',
  },
  admin: {
    title: 'Administration',
    subtitle: 'System overview, authorized user roles, and security event logs',
  },
};

export default function App() {
  const [booting, setBooting] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = window.localStorage.getItem('netwatch_theme');
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [activePage, setActivePage] = useState<PageKey>('dashboard');

  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [checkingNow, setCheckingNow] = useState(false);
  const [quickAdding, setQuickAdding] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // Sync Tailwind v4 class-based dark mode cleanly
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('netwatch_theme', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setDashboard(null);
      setActivePage('dashboard');
    });
  }, []);

  // Bootstrap session & setup status (with timeout guard so spinner can never hang)
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);

    async function init() {
      try {
        const setup = await apiRequest<{ needsAdminSetup: boolean; smtpConfigured: boolean }>(
          '/api/auth/setup-status',
          { skipAuthRedirect: true, signal: controller.signal }
        );
        if (!active) return;
        setNeedsAdminSetup(setup.needsAdminSetup);
        setSmtpConfigured(setup.smtpConfigured);

        try {
          const me = await apiRequest<{
            user: User;
            csrfToken: string;
            smtpConfigured: boolean;
          }>('/api/auth/me', { skipAuthRedirect: true, signal: controller.signal });
          if (!active) return;
          setCsrfToken(me.csrfToken);
          setUser(me.user);
          setTheme(me.user.theme);
          setSmtpConfigured(me.smtpConfigured);
        } catch {
          // User not signed in yet
        }
      } catch {
        // Leave default state (sign-in screen)
      } finally {
        clearTimeout(timeoutId);
        if (active) setBooting(false);
      }
    }
    init();
    return () => {
      active = false;
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    setDashboardLoading(true);
    try {
      const res = await apiRequest<DashboardResponse>('/api/dashboard');
      setDashboard(res);
      setDashboardError(null);
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'Unable to load dashboard metrics.');
    } finally {
      setDashboardLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    loadDashboard();
    const timer = setInterval(() => {
      loadDashboard();
      setRefreshKey((k) => k + 1);
    }, 20000);
    return () => clearInterval(timer);
  }, [user, loadDashboard]);

  const handleToggleTheme = async () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user) {
      try {
        const res = await apiRequest<{ user: User }>('/api/settings', {
          method: 'PUT',
          body: { theme: next },
        });
        setUser(res.user);
      } catch {
        // Keep local toggle
      }
    }
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/logout', { method: 'POST', skipAuthRedirect: true });
    } catch {
      // Clear local session regardless
    }
    setCsrfToken(null);
    setUser(null);
    setDashboard(null);
    setActivePage('dashboard');
    apiRequest<{ needsAdminSetup: boolean }>('/api/auth/setup-status', { skipAuthRedirect: true })
      .then((res) => setNeedsAdminSetup(res.needsAdminSetup))
      .catch(() => {});
  };

  const handleRunGlobalCheck = async () => {
    setCheckingNow(true);
    try {
      await apiRequest('/api/monitoring/check', { method: 'POST', body: {} });
      await loadDashboard();
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'Monitoring check failed.');
    } finally {
      setCheckingNow(false);
    }
  };

  const handleQuickAdd = async () => {
    setQuickAdding(true);
    try {
      await apiRequest('/api/devices/quick-add', { method: 'POST' });
      await loadDashboard();
      setRefreshKey((k) => k + 1);
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'Could not add starter hosts.');
    } finally {
      setQuickAdding(false);
    }
  };

  const handleDataChanged = () => {
    loadDashboard();
    setRefreshKey((k) => k + 1);
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#070f1d] flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-slate-600 dark:text-slate-300">
          <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
          <span>Loading NetWatch...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        needsAdminSetup={needsAdminSetup}
        smtpConfigured={smtpConfigured}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onAuthenticated={(authedUser, smtp) => {
          setUser(authedUser);
          setTheme(authedUser.theme);
          setSmtpConfigured(smtp);
          setNeedsAdminSetup(false);
          setActivePage('dashboard');
        }}
      />
    );
  }

  // Prevent normal users from displaying the admin view client-side too (backend enforces HTTP 403)
  const effectivePage: PageKey =
    activePage === 'admin' && user.role !== 'admin' ? 'dashboard' : activePage;
  const meta = PAGE_META[effectivePage];

  return (
    <Layout
      user={user}
      activePage={effectivePage}
      onNavigate={setActivePage}
      theme={theme}
      onToggleTheme={handleToggleTheme}
      onLogout={handleLogout}
      onRunGlobalCheck={handleRunGlobalCheck}
      checkingNow={checkingNow}
      pageTitle={meta.title}
      pageSubtitle={meta.subtitle}
    >
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-20 text-sm text-slate-600 dark:text-slate-300">
            <Loader2 className="h-4 w-4 animate-spin text-blue-600 mr-2" />
            <span>Loading view...</span>
          </div>
        }
      >
        {effectivePage === 'dashboard' ? (
          <DashboardPage
            data={dashboard}
            loading={dashboardLoading}
            error={dashboardError}
            theme={theme}
            onNavigate={setActivePage}
            onQuickAdd={handleQuickAdd}
            quickAdding={quickAdding}
            onRunCheck={handleRunGlobalCheck}
            checkingNow={checkingNow}
          />
        ) : null}

        {effectivePage === 'devices' ? (
          <DevicesPage
            defaultIntervalSec={user.defaultIntervalSec}
            defaultThresholdMs={user.defaultLatencyThresholdMs}
            onChanged={handleDataChanged}
          />
        ) : null}

        {effectivePage === 'uptime' ? (
          <UptimePage theme={theme} refreshKey={refreshKey} />
        ) : null}

        {effectivePage === 'analytics' ? (
          <AnalyticsPage theme={theme} refreshKey={refreshKey} />
        ) : null}

        {effectivePage === 'alerts' ? <AlertsPage refreshKey={refreshKey} /> : null}

        {effectivePage === 'history' ? <HistoryPage refreshKey={refreshKey} /> : null}

        {effectivePage === 'reports' ? <ReportsPage /> : null}

        {effectivePage === 'settings' ? (
          <SettingsPage
            user={user}
            smtpConfigured={smtpConfigured}
            onUserUpdated={setUser}
            onThemeChange={setTheme}
            onLogout={handleLogout}
          />
        ) : null}

        {effectivePage === 'admin' && user.role === 'admin' ? (
          <AdminPage currentUserId={user.id} />
        ) : null}
      </Suspense>
    </Layout>
  );
}

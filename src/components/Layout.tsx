import { useState, type ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Server,
  Settings,
  ShieldAlert,
  Sun,
  X,
} from 'lucide-react';
import type { PageKey, User } from '../types.ts';
import { BrandMark } from './ui.tsx';

interface LayoutProps {
  user: User;
  activePage: PageKey;
  onNavigate: (page: PageKey) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onLogout: () => void;
  onRunGlobalCheck?: () => void;
  checkingNow?: boolean;
  pageTitle: string;
  pageSubtitle?: string;
  children: ReactNode;
}

const NAV_ITEMS: Array<{ key: PageKey; label: string; icon: typeof LayoutDashboard; adminOnly?: boolean }> = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'devices', label: 'Devices', icon: Server },
  { key: 'uptime', label: 'Uptime', icon: Activity },
  { key: 'analytics', label: 'Analytics', icon: BarChart3 },
  { key: 'alerts', label: 'Alerts', icon: Bell },
  { key: 'history', label: 'History', icon: History },
  { key: 'reports', label: 'Reports', icon: FileText },
  { key: 'settings', label: 'Settings', icon: Settings },
  { key: 'admin', label: 'Administration', icon: ShieldAlert, adminOnly: true },
];

export function Layout({
  user,
  activePage,
  onNavigate,
  theme,
  onToggleTheme,
  onLogout,
  onRunGlobalCheck,
  checkingNow = false,
  pageTitle,
  pageSubtitle,
  children,
}: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const visibleItems = NAV_ITEMS.filter((item) => !item.adminOnly || user.role === 'admin');

  const handleNav = (key: PageKey) => {
    onNavigate(key);
    setMobileOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white dark:bg-[#0a1426] border-r border-slate-200 dark:border-slate-800/90">
      <div className="flex h-16 items-center justify-between px-5 border-b border-slate-200 dark:border-slate-800/80 shrink-0">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-7 w-7 shrink-0" />
          <span className="text-base font-semibold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            NetWatch
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Main navigation">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => handleNav(item.key)}
              className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium whitespace-nowrap ${
                active
                  ? 'bg-blue-600/10 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
              aria-current={active ? 'page' : undefined}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-blue-600 dark:text-blue-400' : ''}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-slate-200 dark:border-slate-800/80 p-4 shrink-0">
        <div className="flex items-center gap-3 mb-3 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-blue-600/15 text-blue-700 dark:text-blue-300 flex items-center justify-center text-xs font-semibold shrink-0">
            {user.name
              .split(/\s+/)
              .map((p) => p[0])
              .join('')
              .slice(0, 2)
              .toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {user.name}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {user.role === 'admin' ? 'Administrator' : 'Standard user'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 whitespace-nowrap"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070f1d] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[80vw] h-full z-10">{sidebarContent}</aside>
        </div>
      ) : null}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-[#0a1426]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800/80 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-semibold tracking-tight text-slate-900 dark:text-white truncate">
                {pageTitle}
              </h1>
              {pageSubtitle ? (
                <p className="hidden sm:block text-xs text-slate-500 dark:text-slate-400 truncate">
                  {pageSubtitle}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onRunGlobalCheck ? (
              <button
                type="button"
                onClick={onRunGlobalCheck}
                disabled={checkingNow}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checkingNow ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{checkingNow ? 'Checking...' : 'Run check'}</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 shrink-0"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

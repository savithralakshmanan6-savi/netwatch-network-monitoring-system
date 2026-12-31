import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, Moon, ShieldCheck, Sun } from 'lucide-react';
import { apiRequest, setCsrfToken } from '../services/api.ts';
import type { User } from '../types.ts';
import { BrandMark, ErrorNotice, SuccessNotice } from './ui.tsx';

type AuthMode = 'login' | 'register' | 'forgot' | 'setup';

interface AuthScreenProps {
  needsAdminSetup: boolean;
  smtpConfigured: boolean;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onAuthenticated: (user: User, smtpConfigured: boolean) => void;
}

export function AuthScreen({
  needsAdminSetup,
  smtpConfigured,
  theme,
  onToggleTheme,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(needsAdminSetup ? 'setup' : 'login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const resetMessages = () => {
    setError(null);
    setInfoMsg(null);
  };

  const switchMode = (next: AuthMode) => {
    resetMessages();
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setMode(next);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    resetMessages();

    const trimmedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (mode === 'forgot') {
      setLoading(true);
      try {
        const res = await apiRequest<{ message?: string }>('/api/forgot-password', {
          method: 'POST',
          body: { email: trimmedEmail },
          skipAuthRedirect: true,
        });
        setInfoMsg(res.message || 'Reset request processed.');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to send reset email.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (mode === 'register' || mode === 'setup') {
      if (name.trim().length < 2) {
        setError('Please enter your full name (at least 2 characters).');
        return;
      }
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
        setError('Password must be at least 8 characters and include both letters and numbers.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!password) {
      setError('Please enter your password.');
      return;
    }

    setLoading(true);
    try {
      const endpoint =
        mode === 'setup'
          ? '/api/auth/setup'
          : mode === 'register'
            ? '/api/register'
            : '/api/login';

      const payload =
        mode === 'login'
          ? { email: trimmedEmail, password, rememberMe }
          : { name: name.trim(), email: trimmedEmail, password };

      const res = await apiRequest<{
        user: User;
        csrfToken: string;
        smtpConfigured: boolean;
      }>(endpoint, {
        method: 'POST',
        body: payload,
        skipAuthRedirect: true,
      });

      setCsrfToken(res.csrfToken);
      onAuthenticated(res.user, res.smtpConfigured);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const title =
    mode === 'setup'
      ? 'Set up administrator account'
      : mode === 'register'
        ? 'Create your account'
        : mode === 'forgot'
          ? 'Reset your password'
          : 'Sign in to NetWatch';

  const subtitle =
    mode === 'setup'
      ? 'No administrator exists yet. Create the first admin account to secure this instance. This setup step locks automatically once completed.'
      : mode === 'register'
        ? 'Standard accounts can monitor their own authorized devices, review alerts, and export private PDF or CSV reports.'
        : mode === 'forgot'
          ? smtpConfigured
            ? 'Enter your registered email address to request a password reset link.'
            : 'Email delivery is currently unconfigured on this server. Submitting will report the exact configuration required.'
          : 'Enter your credentials to access live host monitoring and network analytics.';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070f1d] text-slate-900 dark:text-slate-100 grid lg:grid-cols-12">
      {/* Left branding panel */}
      <div className="hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between bg-[#0a1628] text-white p-12 border-r border-slate-800/80 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-20"
          style={{
            backgroundImage:
              'radial-gradient(circle at 20% 20%, rgba(37, 99, 235, 0.45), transparent 45%), linear-gradient(rgba(148,163,184,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.12) 1px, transparent 1px)',
            backgroundSize: '100% 100%, 48px 48px, 48px 48px',
          }}
        />
        <div className="relative z-10 flex items-center gap-3">
          <BrandMark className="h-8 w-8" />
          <span className="text-xl font-semibold tracking-tight">NetWatch</span>
        </div>

        <div className="relative z-10 max-w-xl">
          <h1 className="text-4xl font-semibold tracking-tight leading-tight text-balance">
            Real-time network visibility with strict access control.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-300">
            Measure actual ICMP response latency, packet loss, and device uptime across authorized hosts. Every metric, alert, and downloadable report is backed by live server probes and isolated per user account.
          </p>

          <div className="mt-10 grid grid-cols-3 gap-6 border-t border-slate-800 pt-8 text-xs">
            <div>
              <div className="font-mono text-base font-semibold text-white">ICMP / TCP</div>
              <div className="mt-1 text-slate-400">Live host probes with packet loss tracking</div>
            </div>
            <div>
              <div className="font-mono text-base font-semibold text-white">RBAC + CSRF</div>
              <div className="mt-1 text-slate-400">Scoped sessions, scrypt hashing & audit logs</div>
            </div>
            <div>
              <div className="font-mono text-base font-semibold text-white">PDF / CSV</div>
              <div className="mt-1 text-slate-400">Authenticated private report exports</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-slate-400">
          <ShieldCheck className="h-4 w-4 text-blue-400 shrink-0" />
          <span>Authorized host monitoring only · Internal and metadata addresses are blocked server-side</span>
        </div>
      </div>

      {/* Right auth form panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between p-6 sm:p-10 lg:p-12">
        <div className="flex items-center justify-between">
          <div className="flex lg:hidden items-center gap-2.5">
            <BrandMark className="h-7 w-7" />
            <span className="text-base font-semibold tracking-tight">NetWatch</span>
          </div>
          <div className="hidden lg:block" />
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0d192d] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 whitespace-nowrap"
            aria-label="Toggle color theme"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
        </div>

        <div className="mx-auto w-full max-w-sm my-auto py-8">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            {title}
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {subtitle}
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            {error ? <ErrorNotice message={error} onDismiss={() => setError(null)} /> : null}
            {infoMsg ? <SuccessNotice message={infoMsg} onDismiss={() => setInfoMsg(null)} /> : null}

            {mode === 'register' || mode === 'setup' ? (
              <div>
                <label
                  htmlFor="auth-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Full name
                </label>
                <input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/40 focus:border-blue-600"
                />
              </div>
            ) : null}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/40 focus:border-blue-600"
              />
            </div>

            {mode !== 'forgot' ? (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Password
                  </label>
                  {mode === 'login' ? (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Forgot password?
                    </button>
                  ) : null}
                </div>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'login' ? 'Enter your password' : 'Min 8 chars, letter + number'}
                    required
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] pl-3.5 pr-10 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/40 focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            ) : null}

            {mode === 'register' || mode === 'setup' ? (
              <div>
                <label
                  htmlFor="auth-confirm"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Confirm password
                </label>
                <input
                  id="auth-confirm"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0b1526] px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600/40 focus:border-blue-600"
                />
              </div>
            ) : null}

            {mode === 'login' ? (
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-600"
                />
                <span>Keep me signed in for 7 days (secure HttpOnly cookie)</span>
              </label>
            ) : null}

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 px-4 py-2.5 text-sm font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#070f1d]"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>
                {mode === 'setup'
                  ? 'Create administrator account'
                  : mode === 'register'
                    ? 'Create account'
                    : mode === 'forgot'
                      ? 'Request reset link'
                      : 'Sign in'}
              </span>
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 text-center">
            {mode === 'login' ? (
              <>
                New to NetWatch?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Create an account
                </button>
              </>
            ) : mode === 'setup' ? (
              <>
                Already configured?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Sign in instead
                </button>
              </>
            ) : (
              <>
                Remember your credentials?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Back to sign in
                </button>
              </>
            )}
          </div>
        </div>

        <div className="text-center text-xs text-slate-500 dark:text-slate-500">
          NetWatch · Protected by scrypt hashing & server-side session verification
        </div>
      </div>
    </div>
  );
}

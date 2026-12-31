import crypto from 'node:crypto';
import path from 'node:path';

const isProduction = process.env.NODE_ENV === 'production';

const rawSecret = process.env.SESSION_SECRET?.trim();
const sessionSecret =
  rawSecret && rawSecret.length >= 16
    ? rawSecret
    : crypto.randomBytes(32).toString('hex');

const dataDir = path.resolve(process.cwd(), 'data');
const dbPath = process.env.DB_PATH?.trim()
  ? path.resolve(process.env.DB_PATH.trim())
  : path.join(dataDir, 'netwatch.db');
const reportsDir = path.join(dataDir, 'reports');

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const smtpHost = process.env.SMTP_HOST?.trim() ?? '';
const smtpUser = process.env.SMTP_USER?.trim() ?? '';
const smtpPass = process.env.SMTP_PASS?.trim() ?? '';
const smtpFrom = process.env.SMTP_FROM?.trim() ?? '';
const smtpPort = Number.parseInt(process.env.SMTP_PORT?.trim() ?? '587', 10);

export const config = {
  isProduction,
  port: Number.parseInt(process.env.PORT ?? '3000', 10) || 3000,
  sessionSecret,
  dataDir,
  dbPath,
  reportsDir,
  allowedOrigins,
  sessionCookieName: 'netwatch_session',
  sessionDurationMs: 24 * 60 * 60 * 1000, // 24 hours
  rememberMeDurationMs: 7 * 24 * 60 * 60 * 1000, // 7 days
  schedulerTickMs: 15 * 1000, // check due devices every 15s
  maxConcurrentProbes: 5,
  loginWindowMinutes: 15,
  maxFailedPerEmailIp: 5,
  maxFailedPerIp: 15,
  smtpConfigured: Boolean(smtpHost && smtpUser && smtpPass && smtpFrom),
  smtp: {
    host: smtpHost,
    port: Number.isFinite(smtpPort) ? smtpPort : 587,
    user: smtpUser,
    pass: smtpPass,
    from: smtpFrom,
  },
} as const;

import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { config } from './config.ts';
import { getDb } from './db.ts';
import { getSchedulerMeta, runChecksBatch, runDeviceCheck } from './monitor.ts';
import { generateCsvReport, generatePdfReport } from './reports.ts';
import {
  checkLoginRateLimit,
  clearSessionCookie,
  generateOpaqueToken,
  getClientIp,
  hashPassword,
  hashToken,
  isStrongPassword,
  isTrustedOrigin,
  logSecurityEvent,
  parseCookies,
  recordLoginAttempt,
  resolveSafeReportPath,
  sanitizeText,
  setSessionCookie,
  validateMonitorHost,
  verifyPassword,
} from './security.ts';
import type { AlertRow, DeviceRow, MonitoringCheckRow, PublicUser, ReportRow, SessionContext, UserRow } from './types.ts';

declare global {
  namespace Express {
    interface Request {
      sessionCtx?: SessionContext;
    }
  }
}

function toPublicUser(user: UserRow): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    defaultIntervalSec: user.default_interval_sec,
    defaultLatencyThresholdMs: user.default_latency_threshold_ms,
    alertOnOffline: user.alert_on_offline === 1,
    alertOnLatency: user.alert_on_latency === 1,
    alertOnPacketLoss: user.alert_on_packet_loss === 1,
    alertOnRecovery: user.alert_on_recovery === 1,
    theme: user.theme,
    createdAt: user.created_at,
  };
}

function toPublicDevice(d: DeviceRow) {
  return {
    id: d.id,
    userId: d.user_id,
    name: d.name,
    host: d.host,
    description: d.description,
    intervalSec: d.interval_sec,
    latencyThresholdMs: d.latency_threshold_ms,
    currentStatus: d.current_status,
    lastResponseMs: d.last_response_ms,
    lastPacketLoss: d.last_packet_loss,
    lastProbeMethod: d.last_probe_method,
    lastError: d.last_error,
    lastCheckedAt: d.last_checked_at,
    lastSuccessAt: d.last_success_at,
    createdAt: d.created_at,
    updatedAt: d.updated_at,
  };
}

function createSession(
  req: Request,
  res: Response,
  userId: number,
  rememberMe: boolean
): { csrfToken: string; expiresAt: string } {
  const db = getDb();
  const token = generateOpaqueToken();
  const tokenHash = hashToken(token);
  const csrfToken = generateOpaqueToken();
  const now = new Date();
  const duration = rememberMe ? config.rememberMeDurationMs : config.sessionDurationMs;
  const expiresAt = new Date(now.getTime() + duration).toISOString();

  db.prepare(`
    INSERT INTO sessions (token_hash, csrf_token, user_id, remember_me, expires_at, created_at, last_seen_at, ip_address, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    tokenHash,
    csrfToken,
    userId,
    rememberMe ? 1 : 0,
    expiresAt,
    now.toISOString(),
    now.toISOString(),
    getClientIp(req),
    (req.headers['user-agent'] || 'unknown').toString().slice(0, 200)
  );

  setSessionCookie(req, res, token, rememberMe);
  return { csrfToken, expiresAt };
}

function getSessionFromRequest(req: Request): SessionContext | null {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[config.sessionCookieName];
  if (!rawToken || rawToken.length < 32) return null;

  const db = getDb();
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT s.id AS session_id, s.csrf_token, s.expires_at, u.*
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as (UserRow & { session_id: number; csrf_token: string; expires_at: string }) | undefined;

  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(row.session_id);
    return null;
  }

  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    row.session_id
  );

  return {
    sessionId: row.session_id,
    csrfToken: row.csrf_token,
    expiresAt: row.expires_at,
    user: row,
  };
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const ctx = getSessionFromRequest(req);
  if (!ctx) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.sessionCtx = ctx;
  next();
}

function requireCsrf(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  if (!isTrustedOrigin(req)) {
    const db = getDb();
    logSecurityEvent(db, {
      userId: req.sessionCtx?.user.id ?? null,
      eventType: 'csrf_origin_rejected',
      severity: 'warning',
      details: `Rejected cross-origin ${req.method} request to ${req.path}`,
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'Cross-origin request rejected.' });
    return;
  }
  const sessionCtx = req.sessionCtx;
  if (sessionCtx) {
    const headerToken = req.headers['x-csrf-token'];
    if (
      typeof headerToken !== 'string' ||
      headerToken.length !== sessionCtx.csrfToken.length ||
      !crypto.timingSafeEqual(Buffer.from(headerToken), Buffer.from(sessionCtx.csrfToken))
    ) {
      const db = getDb();
      logSecurityEvent(db, {
        userId: sessionCtx.user.id,
        eventType: 'csrf_token_invalid',
        severity: 'warning',
        details: `Invalid CSRF token on ${req.method} ${req.path}`,
        ipAddress: getClientIp(req),
      });
      res.status(403).json({ error: 'Invalid security token. Please refresh and try again.' });
      return;
    }
  } else if (req.headers['x-requested-with'] !== 'NetWatch') {
    res.status(403).json({ error: 'Missing request verification header.' });
    return;
  }
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.sessionCtx) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.sessionCtx.user.role !== 'admin') {
    const db = getDb();
    logSecurityEvent(db, {
      userId: req.sessionCtx.user.id,
      emailAttempt: req.sessionCtx.user.email,
      eventType: 'unauthorized_admin_access',
      severity: 'warning',
      details: `Normal user attempted to access admin endpoint ${req.method} ${req.path}`,
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'Administrator privileges are required for this action.' });
    return;
  }
  next();
}

function parsePositiveId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

const registerSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters.').max(80),
  email: z.string().email('Enter a valid email address.').max(120),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
});

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address.').max(120),
  password: z.string().min(1, 'Password is required.').max(128),
  rememberMe: z.boolean().optional(),
});

const deviceSchema = z.object({
  name: z.string().min(2, 'Device name must be at least 2 characters.').max(80),
  host: z.string().min(1, 'IP address or hostname is required.').max(253),
  description: z.string().max(240).optional(),
  intervalSec: z.number().int().min(15).max(3600).optional(),
  latencyThresholdMs: z.number().int().min(10).max(10000).optional(),
});

const settingsSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  defaultIntervalSec: z.number().int().min(15).max(3600).optional(),
  defaultLatencyThresholdMs: z.number().int().min(10).max(10000).optional(),
  alertOnOffline: z.boolean().optional(),
  alertOnLatency: z.boolean().optional(),
  alertOnPacketLoss: z.boolean().optional(),
  alertOnRecovery: z.boolean().optional(),
  theme: z.enum(['dark', 'light']).optional(),
});

export const apiRouter = Router();

// Public auth bootstrap status
apiRouter.get('/auth/setup-status', (_req, res) => {
  const db = getDb();
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'`).get() as { cnt: number };
  res.json({
    needsAdminSetup: row.cnt === 0,
    smtpConfigured: config.smtpConfigured,
  });
});

// One-time initial admin setup (locks permanently once an admin account exists)
apiRouter.post('/auth/setup', requireCsrf, (req, res) => {
  const db = getDb();
  const existing = db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'`).get() as { cnt: number };
  if (existing.cnt > 0) {
    res.status(409).json({ error: 'Initial administrator account has already been configured.' });
    return;
  }

  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input.' });
    return;
  }

  const pwCheck = isStrongPassword(parsed.data.password);
  if (!pwCheck.ok) {
    res.status(400).json({ error: pwCheck.message });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const name = sanitizeText(parsed.data.name, 80);
  const now = new Date().toISOString();
  const passwordHash = hashPassword(parsed.data.password);

  try {
    const insert = db
      .prepare(`
        INSERT INTO users (name, email, password_hash, role, created_at, updated_at)
        VALUES (?, ?, ?, 'admin', ?, ?)
      `)
      .run(name, email, passwordHash, now, now);

    const user = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(Number(insert.lastInsertRowid)) as unknown as UserRow;

    const { csrfToken, expiresAt } = createSession(req, res, user.id, false);
    logSecurityEvent(db, {
      userId: user.id,
      emailAttempt: email,
      eventType: 'admin_setup_completed',
      severity: 'info',
      details: 'Initial administrator account created and setup locked.',
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      user: toPublicUser(user),
      csrfToken,
      expiresAt,
      smtpConfigured: config.smtpConfigured,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    res.status(500).json({ error: 'Failed to create administrator account.' });
  }
});

// Public user registration (always assigns normal 'user' role)
apiRouter.post('/register', requireCsrf, (req, res) => {
  const db = getDb();
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data.' });
    return;
  }

  const pwCheck = isStrongPassword(parsed.data.password);
  if (!pwCheck.ok) {
    res.status(400).json({ error: pwCheck.message });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const name = sanitizeText(parsed.data.name, 80);
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) {
    res.status(409).json({ error: 'Unable to register with this email address.' });
    return;
  }

  const now = new Date().toISOString();
  const passwordHash = hashPassword(parsed.data.password);
  const insert = db
    .prepare(`
      INSERT INTO users (name, email, password_hash, role, created_at, updated_at)
      VALUES (?, ?, ?, 'user', ?, ?)
    `)
    .run(name, email, passwordHash, now, now);

  const user = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(Number(insert.lastInsertRowid)) as unknown as UserRow;

  const { csrfToken, expiresAt } = createSession(req, res, user.id, false);
  logSecurityEvent(db, {
    userId: user.id,
    emailAttempt: email,
    eventType: 'user_registered',
    severity: 'info',
    details: 'New standard user account registered.',
    ipAddress: getClientIp(req),
  });

  res.status(201).json({
    user: toPublicUser(user),
    csrfToken,
    expiresAt,
    smtpConfigured: config.smtpConfigured,
  });
});

// Login with rate limiting and session regeneration
apiRouter.post('/login', requireCsrf, (req, res) => {
  const db = getDb();
  const ip = getClientIp(req);
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Enter email and password.' });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const rate = checkLoginRateLimit(db, ip, email);
  if (!rate.allowed) {
    logSecurityEvent(db, {
      emailAttempt: email,
      eventType: 'login_rate_limited',
      severity: 'warning',
      details: 'Repeated failed login attempts throttled.',
      ipAddress: ip,
    });
    res.status(429).json({
      error: `Too many failed sign-in attempts. Please wait ${rate.retryAfterMinutes} minutes before trying again.`,
    });
    return;
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  const valid = user ? verifyPassword(parsed.data.password, user.password_hash) : false;

  if (!user || !valid) {
    recordLoginAttempt(db, ip, email, false);
    logSecurityEvent(db, {
      userId: user?.id ?? null,
      emailAttempt: email,
      eventType: 'login_failed',
      severity: 'warning',
      details: 'Invalid email or password submitted.',
      ipAddress: ip,
    });
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  // Regenerate session: remove any prior session cookie presented during login
  const oldCookies = parseCookies(req.headers.cookie);
  if (oldCookies[config.sessionCookieName]) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(
      hashToken(oldCookies[config.sessionCookieName])
    );
  }

  recordLoginAttempt(db, ip, email, true);
  const { csrfToken, expiresAt } = createSession(req, res, user.id, Boolean(parsed.data.rememberMe));

  logSecurityEvent(db, {
    userId: user.id,
    emailAttempt: email,
    eventType: 'login_success',
    severity: 'info',
    details: parsed.data.rememberMe ? 'Signed in with extended session (7 days).' : 'Signed in (24h session).',
    ipAddress: ip,
  });

  res.json({
    user: toPublicUser(user),
    csrfToken,
    expiresAt,
    smtpConfigured: config.smtpConfigured,
  });
});

// Current session
apiRouter.get('/auth/me', (req, res) => {
  const ctx = getSessionFromRequest(req);
  if (!ctx) {
    res.status(401).json({ error: 'Not authenticated.' });
    return;
  }
  res.json({
    user: toPublicUser(ctx.user),
    csrfToken: ctx.csrfToken,
    expiresAt: ctx.expiresAt,
    smtpConfigured: config.smtpConfigured,
  });
});

// Logout
apiRouter.post('/logout', requireAuth, requireCsrf, (req, res) => {
  const db = getDb();
  const ctx = req.sessionCtx!;
  db.prepare('DELETE FROM sessions WHERE id = ?').run(ctx.sessionId);
  clearSessionCookie(req, res);
  logSecurityEvent(db, {
    userId: ctx.user.id,
    emailAttempt: ctx.user.email,
    eventType: 'logout',
    severity: 'info',
    details: 'User signed out and session invalidated.',
    ipAddress: getClientIp(req),
  });
  res.json({ ok: true });
});

// Forgot password (honest SMTP check — never simulates email delivery)
apiRouter.post('/forgot-password', requireCsrf, (req, res) => {
  const parsed = z.object({ email: z.string().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (!config.smtpConfigured) {
    res.status(503).json({
      error:
        'Password reset email delivery is not configured on this server. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM in environment variables to enable email resets.',
    });
    return;
  }
  // If SMTP is configured in a deployment, a real SMTP mailer integration should be attached here.
  res.status(501).json({
    error:
      'SMTP variables were detected, but an external mail transport client is not installed in this runtime. Configure an SMTP transport to dispatch reset links.',
  });
});

// Reset password via verified single-use token
apiRouter.post('/reset-password', requireCsrf, (req, res) => {
  const parsed = z
    .object({
      token: z.string().min(32).max(200),
      newPassword: z.string().min(8).max(128),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid reset token and new password are required.' });
    return;
  }
  const pwCheck = isStrongPassword(parsed.data.newPassword);
  if (!pwCheck.ok) {
    res.status(400).json({ error: pwCheck.message });
    return;
  }

  const db = getDb();
  const tokenHash = hashToken(parsed.data.token);
  const record = db
    .prepare(
      `SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?`
    )
    .get(tokenHash) as { id: number; user_id: number; expires_at: string; used_at: string | null } | undefined;

  if (!record || record.used_at || Date.parse(record.expires_at) <= Date.now()) {
    res.status(400).json({ error: 'This password reset link is invalid or has expired.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    now,
    record.user_id
  );
  db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(now, record.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(record.user_id);

  logSecurityEvent(db, {
    userId: record.user_id,
    eventType: 'password_reset',
    severity: 'info',
    details: 'Password updated via reset token and existing sessions revoked.',
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true, message: 'Password updated. Please sign in with your new password.' });
});

// Change password (authenticated)
apiRouter.put('/auth/password', requireAuth, requireCsrf, (req, res) => {
  const parsed = z
    .object({
      currentPassword: z.string().min(1),
      newPassword: z.string().min(8).max(128),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide current password and a new password (min 8 chars).' });
    return;
  }

  const ctx = req.sessionCtx!;
  if (!verifyPassword(parsed.data.currentPassword, ctx.user.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  const pwCheck = isStrongPassword(parsed.data.newPassword);
  if (!pwCheck.ok) {
    res.status(400).json({ error: pwCheck.message });
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    now,
    ctx.user.id
  );
  // Revoke other active sessions for this user
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(ctx.user.id, ctx.sessionId);

  logSecurityEvent(db, {
    userId: ctx.user.id,
    emailAttempt: ctx.user.email,
    eventType: 'password_changed',
    severity: 'info',
    details: 'User changed account password and revoked other sessions.',
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true, message: 'Password updated successfully.' });
});

// Dashboard metrics (100% live from SQLite)
apiRouter.get('/dashboard', requireAuth, (req, res) => {
  const db = getDb();
  const userId = req.sessionCtx!.user.id;
  const devices = db
    .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY name ASC')
    .all(userId) as unknown as DeviceRow[];

  const totalDevices = devices.length;
  const onlineDevices = devices.filter((d) => d.current_status === 'online').length;
  const slowDevices = devices.filter((d) => d.current_status === 'slow').length;
  const offlineDevices = devices.filter((d) => d.current_status === 'offline').length;
  const pendingDevices = devices.filter((d) => d.current_status === 'pending').length;

  const last24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const stats = db
    .prepare(
      `SELECT
        COUNT(*) AS total_valid,
        SUM(CASE WHEN status IN ('online', 'slow') THEN 1 ELSE 0 END) AS ok_count,
        AVG(CASE WHEN response_ms IS NOT NULL THEN response_ms END) AS avg_ms,
        AVG(packet_loss) AS avg_loss,
        MAX(checked_at) AS latest_check
       FROM monitoring_checks
       WHERE user_id = ? AND is_valid = 1 AND checked_at >= ?`
    )
    .get(userId, last24h) as {
    total_valid: number;
    ok_count: number | null;
    avg_ms: number | null;
    avg_loss: number | null;
    latest_check: string | null;
  };

  const overallUptime =
    stats.total_valid > 0
      ? Number((((stats.ok_count || 0) / stats.total_valid) * 100).toFixed(2))
      : null;

  const avgResponseMs = stats.avg_ms !== null ? Number(stats.avg_ms.toFixed(1)) : null;
  const packetLoss = stats.avg_loss !== null ? Number(stats.avg_loss.toFixed(1)) : null;

  let networkHealth: 'Healthy' | 'Warning' | 'Critical' | 'No data' = 'No data';
  if (totalDevices > 0 && stats.total_valid > 0) {
    if (offlineDevices > 0 || (overallUptime !== null && overallUptime < 90)) {
      networkHealth = 'Critical';
    } else if (slowDevices > 0 || (packetLoss !== null && packetLoss > 2)) {
      networkHealth = 'Warning';
    } else {
      networkHealth = 'Healthy';
    }
  }

  const recentAlerts = db
    .prepare('SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC LIMIT 6')
    .all(userId) as unknown as AlertRow[];

  const trendRows = db
    .prepare(
      `SELECT
        strftime('%Y-%m-%dT%H:%M', checked_at) AS bucket,
        AVG(response_ms) AS avg_ms,
        AVG(packet_loss) AS avg_loss,
        COUNT(*) AS checks
       FROM monitoring_checks
       WHERE user_id = ? AND is_valid = 1 AND checked_at >= ?
       GROUP BY bucket
       ORDER BY bucket ASC
       LIMIT 60`
    )
    .all(userId, last24h) as Array<{ bucket: string; avg_ms: number | null; avg_loss: number | null; checks: number }>;

  res.json({
    metrics: {
      totalDevices,
      onlineDevices,
      offlineDevices,
      slowDevices,
      pendingDevices,
      overallUptime,
      avgResponseMs,
      packetLoss,
      networkHealth,
      lastCheckedAt: stats.latest_check,
    },
    scheduler: getSchedulerMeta(),
    devices: devices.map(toPublicDevice),
    recentAlerts: recentAlerts.map((a) => ({
      id: a.id,
      deviceId: a.device_id,
      deviceName: a.device_name,
      alertType: a.alert_type,
      severity: a.severity,
      title: a.title,
      description: a.description,
      responseMs: a.response_ms,
      packetLoss: a.packet_loss,
      status: a.status,
      createdAt: a.created_at,
    })),
    performanceSeries: trendRows.map((r) => ({
      timestamp: r.bucket,
      avgLatencyMs: r.avg_ms !== null ? Number(r.avg_ms.toFixed(2)) : null,
      packetLoss: r.avg_loss !== null ? Number(r.avg_loss.toFixed(2)) : 0,
      checks: r.checks,
    })),
  });
});

// Device management
apiRouter.get('/devices', requireAuth, (req, res) => {
  const db = getDb();
  const userId = req.sessionCtx!.user.id;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : '';

  const devices = db
    .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as unknown as DeviceRow[];

  const filtered = devices.filter((d) => {
    if (statusFilter && statusFilter !== 'all' && d.current_status !== statusFilter) return false;
    if (search) {
      const hay = `${d.name} ${d.host} ${d.description}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  res.json({ devices: filtered.map(toPublicDevice) });
});

apiRouter.get('/devices/:id', requireAuth, (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid device ID.' });
    return;
  }
  const db = getDb();
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as unknown as DeviceRow | undefined;
  if (!device) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  if (device.user_id !== req.sessionCtx!.user.id && req.sessionCtx!.user.role !== 'admin') {
    logSecurityEvent(db, {
      userId: req.sessionCtx!.user.id,
      emailAttempt: req.sessionCtx!.user.email,
      eventType: 'unauthorized_device_access',
      severity: 'warning',
      details: `Blocked attempt to read device #${id} belonging to another user.`,
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'You do not have permission to view this device.' });
    return;
  }

  const recentChecks = db
    .prepare(
      `SELECT * FROM monitoring_checks WHERE device_id = ? ORDER BY checked_at DESC LIMIT 30`
    )
    .all(id) as unknown as MonitoringCheckRow[];

  res.json({
    device: toPublicDevice(device),
    recentChecks: recentChecks.map((c) => ({
      id: c.id,
      status: c.status,
      responseMs: c.response_ms,
      minMs: c.min_ms,
      maxMs: c.max_ms,
      jitterMs: c.jitter_ms,
      packetLoss: c.packet_loss,
      packetsSent: c.packets_sent,
      packetsReceived: c.packets_received,
      probeMethod: c.probe_method,
      errorMessage: c.error_message,
      isValid: c.is_valid === 1,
      checkedAt: c.checked_at,
    })),
  });
});

apiRouter.post('/devices', requireAuth, requireCsrf, async (req, res) => {
  const parsed = deviceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid device fields.' });
    return;
  }

  const hostCheck = validateMonitorHost(parsed.data.host);
  if (!hostCheck.valid) {
    res.status(400).json({ error: hostCheck.error });
    return;
  }

  const db = getDb();
  const user = req.sessionCtx!.user;
  const now = new Date().toISOString();
  const intervalSec = parsed.data.intervalSec ?? user.default_interval_sec;
  const thresholdMs = parsed.data.latencyThresholdMs ?? user.default_latency_threshold_ms;

  const insert = db
    .prepare(`
      INSERT INTO devices (
        user_id, name, host, description, interval_sec, latency_threshold_ms, current_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `)
    .run(
      user.id,
      sanitizeText(parsed.data.name, 80),
      hostCheck.host,
      sanitizeText(parsed.data.description ?? '', 240),
      intervalSec,
      thresholdMs,
      now,
      now
    );

  const deviceId = Number(insert.lastInsertRowid);
  const created = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as unknown as DeviceRow;

  // Immediately run a real monitoring probe so the user sees live telemetry right away
  try {
    await runDeviceCheck(db, created);
  } catch {
    // Error is already captured inside runDeviceCheck
  }
  const updated = db.prepare('SELECT * FROM devices WHERE id = ?').get(deviceId) as unknown as DeviceRow;
  res.status(201).json({ device: toPublicDevice(updated) });
});

// User-triggered helper to add standard public DNS/web hosts and run REAL probes against them
apiRouter.post('/devices/quick-add', requireAuth, requireCsrf, async (req, res) => {
  const db = getDb();
  const user = req.sessionCtx!.user;
  const starters = [
    { name: 'Cloudflare DNS', host: '1.1.1.1', description: 'Public anycast DNS resolver' },
    { name: 'Google Public DNS', host: '8.8.8.8', description: 'Primary public DNS endpoint' },
    { name: 'Quad9 DNS', host: 'dns.quad9.net', description: 'Security-filtered recursive DNS' },
  ];

  const existingHosts = new Set(
    (db.prepare('SELECT host FROM devices WHERE user_id = ?').all(user.id) as Array<{ host: string }>).map(
      (r) => r.host.toLowerCase()
    )
  );

  const createdDevices: DeviceRow[] = [];
  const now = new Date().toISOString();

  for (const s of starters) {
    if (existingHosts.has(s.host)) continue;
    const insert = db
      .prepare(`
        INSERT INTO devices (
          user_id, name, host, description, interval_sec, latency_threshold_ms, current_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
      `)
      .run(
        user.id,
        s.name,
        s.host,
        s.description,
        user.default_interval_sec,
        user.default_latency_threshold_ms,
        now,
        now
      );
    const dev = db
      .prepare('SELECT * FROM devices WHERE id = ?')
      .get(Number(insert.lastInsertRowid)) as unknown as DeviceRow;
    createdDevices.push(dev);
  }

  if (createdDevices.length > 0) {
    await runChecksBatch(db, createdDevices);
  }

  const allUserDevices = db
    .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY created_at DESC')
    .all(user.id) as unknown as DeviceRow[];

  res.status(201).json({
    addedCount: createdDevices.length,
    devices: allUserDevices.map(toPublicDevice),
  });
});

apiRouter.put('/devices/:id', requireAuth, requireCsrf, (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid device ID.' });
    return;
  }
  const db = getDb();
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as unknown as DeviceRow | undefined;
  if (!device) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  if (device.user_id !== req.sessionCtx!.user.id) {
    logSecurityEvent(db, {
      userId: req.sessionCtx!.user.id,
      emailAttempt: req.sessionCtx!.user.email,
      eventType: 'unauthorized_device_modify',
      severity: 'warning',
      details: `Blocked attempt to modify device #${id} belonging to another user.`,
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'You do not have permission to edit this device.' });
    return;
  }

  const parsed = deviceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid device fields.' });
    return;
  }

  const hostCheck = validateMonitorHost(parsed.data.host);
  if (!hostCheck.valid) {
    res.status(400).json({ error: hostCheck.error });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE devices
    SET name = ?, host = ?, description = ?, interval_sec = ?, latency_threshold_ms = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    sanitizeText(parsed.data.name, 80),
    hostCheck.host,
    sanitizeText(parsed.data.description ?? '', 240),
    parsed.data.intervalSec ?? device.interval_sec,
    parsed.data.latencyThresholdMs ?? device.latency_threshold_ms,
    now,
    id,
    req.sessionCtx!.user.id
  );

  const updated = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as unknown as DeviceRow;
  res.json({ device: toPublicDevice(updated) });
});

apiRouter.delete('/devices/:id', requireAuth, requireCsrf, (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid device ID.' });
    return;
  }
  const db = getDb();
  const device = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as unknown as DeviceRow | undefined;
  if (!device) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  if (device.user_id !== req.sessionCtx!.user.id) {
    logSecurityEvent(db, {
      userId: req.sessionCtx!.user.id,
      emailAttempt: req.sessionCtx!.user.email,
      eventType: 'unauthorized_device_delete',
      severity: 'warning',
      details: `Blocked attempt to delete device #${id} belonging to another user.`,
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'You do not have permission to delete this device.' });
    return;
  }

  db.prepare('DELETE FROM devices WHERE id = ? AND user_id = ?').run(id, req.sessionCtx!.user.id);
  res.json({ ok: true });
});

// Monitoring snapshot & manual check trigger
apiRouter.get('/monitoring', requireAuth, (req, res) => {
  const db = getDb();
  const userId = req.sessionCtx!.user.id;
  const devices = db
    .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY name ASC')
    .all(userId) as unknown as DeviceRow[];

  res.json({
    scheduler: getSchedulerMeta(),
    devices: devices.map(toPublicDevice),
  });
});

apiRouter.post('/monitoring/check', requireAuth, requireCsrf, async (req, res) => {
  const db = getDb();
  const userId = req.sessionCtx!.user.id;
  const rawDeviceId = req.body?.deviceId;

  let targets: DeviceRow[] = [];
  if (rawDeviceId !== undefined && rawDeviceId !== null && rawDeviceId !== '') {
    const id = parsePositiveId(String(rawDeviceId));
    if (!id) {
      res.status(400).json({ error: 'Invalid device ID.' });
      return;
    }
    const dev = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as unknown as DeviceRow | undefined;
    if (!dev) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    if (dev.user_id !== userId) {
      res.status(403).json({ error: 'You do not have permission to check this device.' });
      return;
    }
    targets = [dev];
  } else {
    targets = db
      .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY name ASC')
      .all(userId) as unknown as DeviceRow[];
  }

  if (targets.length === 0) {
    res.json({ checkedCount: 0, results: [], devices: [] });
    return;
  }

  const results = await runChecksBatch(db, targets);
  const refreshed = db
    .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY name ASC')
    .all(userId) as unknown as DeviceRow[];

  res.json({
    checkedCount: results.length,
    checkedAt: new Date().toISOString(),
    results: results.map((c) => ({
      id: c.id,
      deviceId: c.device_id,
      status: c.status,
      responseMs: c.response_ms,
      packetLoss: c.packet_loss,
      probeMethod: c.probe_method,
      errorMessage: c.error_message,
      checkedAt: c.checked_at,
    })),
    devices: refreshed.map(toPublicDevice),
  });
});

// Network History (paginated, searchable, filtered)
apiRouter.get('/monitoring/history', requireAuth, (req, res) => {
  const db = getDb();
  const userId = req.sessionCtx!.user.id;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const deviceIdParam = typeof req.query.deviceId === 'string' ? req.query.deviceId.trim() : '';
  const statusParam = typeof req.query.status === 'string' ? req.query.status.trim() : '';
  const fromParam = typeof req.query.from === 'string' ? req.query.from.trim() : '';
  const toParam = typeof req.query.to === 'string' ? req.query.to.trim() : '';
  const page = Math.max(1, Number.parseInt(String(req.query.page ?? '1'), 10) || 1);
  const pageSize = Math.min(100, Math.max(5, Number.parseInt(String(req.query.pageSize ?? '20'), 10) || 20));

  const conditions: string[] = ['c.user_id = ?'];
  const params: Array<string | number> = [userId];

  if (deviceIdParam && deviceIdParam !== 'all') {
    const did = parsePositiveId(deviceIdParam);
    if (did) {
      conditions.push('c.device_id = ?');
      params.push(did);
    }
  }
  if (statusParam && statusParam !== 'all' && ['online', 'slow', 'offline', 'error'].includes(statusParam)) {
    conditions.push('c.status = ?');
    params.push(statusParam);
  }
  if (fromParam && !Number.isNaN(Date.parse(fromParam))) {
    conditions.push('c.checked_at >= ?');
    params.push(new Date(fromParam).toISOString());
  }
  if (toParam && !Number.isNaN(Date.parse(toParam))) {
    const endDate = new Date(toParam);
    if (toParam.length === 10) endDate.setUTCHours(23, 59, 59, 999);
    conditions.push('c.checked_at <= ?');
    params.push(endDate.toISOString());
  }
  if (search) {
    conditions.push('(LOWER(d.name) LIKE ? OR LOWER(d.host) LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like);
  }

  const whereClause = conditions.join(' AND ');
  const countRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM monitoring_checks c
       JOIN devices d ON d.id = c.device_id
       WHERE ${whereClause}`
    )
    .get(...params) as { cnt: number };

  const offset = (page - 1) * pageSize;
  const rows = db
    .prepare(
      `SELECT c.*, d.name AS device_name, d.host AS device_host
       FROM monitoring_checks c
       JOIN devices d ON d.id = c.device_id
       WHERE ${whereClause}
       ORDER BY c.checked_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset) as unknown as Array<MonitoringCheckRow & { device_name: string; device_host: string }>;

  res.json({
    total: countRow.cnt,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(countRow.cnt / pageSize)),
    items: rows.map((r) => ({
      id: r.id,
      deviceId: r.device_id,
      deviceName: r.device_name,
      host: r.device_host,
      status: r.status,
      responseMs: r.response_ms,
      minMs: r.min_ms,
      maxMs: r.max_ms,
      jitterMs: r.jitter_ms,
      packetLoss: r.packet_loss,
      packetsSent: r.packets_sent,
      packetsReceived: r.packets_received,
      probeMethod: r.probe_method,
      errorMessage: r.error_message,
      isValid: r.is_valid === 1,
      checkedAt: r.checked_at,
    })),
  });
});

// Analytics
apiRouter.get('/analytics', requireAuth, (req, res) => {
  const db = getDb();
  const userId = req.sessionCtx!.user.id;
  const range = typeof req.query.range === 'string' ? req.query.range : '24h';
  const deviceIdParam = typeof req.query.deviceId === 'string' ? req.query.deviceId : 'all';

  let fromIso: string;
  let toIso = new Date().toISOString();
  if (range === '7d') {
    fromIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  } else if (range === '30d') {
    fromIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  } else if (range === 'custom') {
    const rawFrom = typeof req.query.from === 'string' ? req.query.from : '';
    const rawTo = typeof req.query.to === 'string' ? req.query.to : '';
    fromIso = !Number.isNaN(Date.parse(rawFrom))
      ? new Date(rawFrom).toISOString()
      : new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    if (!Number.isNaN(Date.parse(rawTo))) {
      const end = new Date(rawTo);
      if (rawTo.length === 10) end.setUTCHours(23, 59, 59, 999);
      toIso = end.toISOString();
    }
  } else {
    fromIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  }

  const conditions = ['user_id = ?', 'checked_at >= ?', 'checked_at <= ?'];
  const params: Array<string | number> = [userId, fromIso, toIso];
  if (deviceIdParam !== 'all') {
    const did = parsePositiveId(deviceIdParam);
    if (did) {
      conditions.push('device_id = ?');
      params.push(did);
    }
  }
  const where = conditions.join(' AND ');

  const bucketExpr =
    range === '30d' || range === '7d'
      ? `strftime('%Y-%m-%d %H:00', checked_at)`
      : `strftime('%Y-%m-%dT%H:%M', checked_at)`;

  const timeline = db
    .prepare(
      `SELECT
        ${bucketExpr} AS bucket,
        AVG(CASE WHEN response_ms IS NOT NULL THEN response_ms END) AS avg_latency,
        AVG(CASE WHEN jitter_ms IS NOT NULL THEN jitter_ms END) AS avg_jitter,
        AVG(packet_loss) AS avg_loss,
        SUM(CASE WHEN status IN ('online', 'slow') THEN 1 ELSE 0 END) AS ok_checks,
        SUM(CASE WHEN status = 'offline' THEN 1 ELSE 0 END) AS offline_checks
       FROM monitoring_checks
       WHERE ${where} AND is_valid = 1
       GROUP BY bucket
       ORDER BY bucket ASC
       LIMIT 120`
    )
    .all(...params) as Array<{
    bucket: string;
    avg_latency: number | null;
    avg_jitter: number | null;
    avg_loss: number | null;
    ok_checks: number;
    offline_checks: number;
  }>;

  const statusCounts = db
    .prepare(
      `SELECT status, COUNT(*) AS cnt FROM monitoring_checks WHERE ${where} GROUP BY status`
    )
    .all(...params) as Array<{ status: string; cnt: number }>;

  const devices = db
    .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY name ASC')
    .all(userId) as unknown as DeviceRow[];

  const deviceComparison = devices.map((d) => {
    const row = db
      .prepare(
        `SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status IN ('online', 'slow') THEN 1 ELSE 0 END) AS ok_cnt,
          AVG(CASE WHEN response_ms IS NOT NULL THEN response_ms END) AS avg_ms,
          AVG(packet_loss) AS avg_loss
         FROM monitoring_checks
         WHERE device_id = ? AND user_id = ? AND is_valid = 1
           AND checked_at >= ? AND checked_at <= ?`
      )
      .get(d.id, userId, fromIso, toIso) as {
      total: number;
      ok_cnt: number | null;
      avg_ms: number | null;
      avg_loss: number | null;
    };
    return {
      deviceId: d.id,
      name: d.name,
      host: d.host,
      totalChecks: row.total || 0,
      uptimePercent: row.total > 0 ? Number((((row.ok_cnt || 0) / row.total) * 100).toFixed(2)) : null,
      avgLatencyMs: row.avg_ms !== null ? Number(row.avg_ms.toFixed(2)) : null,
      avgPacketLoss: row.avg_loss !== null ? Number(row.avg_loss.toFixed(2)) : null,
    };
  });

  res.json({
    range,
    from: fromIso,
    to: toIso,
    timeline: timeline.map((t) => ({
      timestamp: t.bucket,
      avgLatencyMs: t.avg_latency !== null ? Number(t.avg_latency.toFixed(2)) : null,
      avgJitterMs: t.avg_jitter !== null ? Number(t.avg_jitter.toFixed(2)) : null,
      packetLoss: t.avg_loss !== null ? Number(t.avg_loss.toFixed(2)) : 0,
      okChecks: t.ok_checks,
      offlineChecks: t.offline_checks,
    })),
    statusDistribution: statusCounts,
    deviceComparison,
    devices: devices.map((d) => ({ id: d.id, name: d.name, host: d.host })),
  });
});

// Uptime tracking
apiRouter.get('/uptime', requireAuth, (req, res) => {
  const db = getDb();
  const userId = req.sessionCtx!.user.id;
  const devices = db
    .prepare('SELECT * FROM devices WHERE user_id = ? ORDER BY name ASC')
    .all(userId) as unknown as DeviceRow[];

  const dayCut = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const weekCut = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const monthCut = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const calcWindow = (deviceId: number, sinceIso: string | null) => {
    const query = sinceIso
      ? `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status IN ('online', 'slow') THEN 1 ELSE 0 END) AS ok_cnt
         FROM monitoring_checks
         WHERE device_id = ? AND user_id = ? AND is_valid = 1 AND checked_at >= ?`
      : `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status IN ('online', 'slow') THEN 1 ELSE 0 END) AS ok_cnt
         FROM monitoring_checks
         WHERE device_id = ? AND user_id = ? AND is_valid = 1`;
    const row = (sinceIso
      ? db.prepare(query).get(deviceId, userId, sinceIso)
      : db.prepare(query).get(deviceId, userId)) as { total: number; ok_cnt: number | null };
    if (!row.total) return null;
    return Number((((row.ok_cnt || 0) / row.total) * 100).toFixed(2));
  };

  const items = devices.map((d) => {
    const invalidCountRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM monitoring_checks WHERE device_id = ? AND user_id = ? AND is_valid = 0`
      )
      .get(d.id, userId) as { cnt: number };

    const validCountRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM monitoring_checks WHERE device_id = ? AND user_id = ? AND is_valid = 1`
      )
      .get(d.id, userId) as { cnt: number };

    const downtimeHistory = db
      .prepare(
        `SELECT id, status, packet_loss, error_message, checked_at
         FROM monitoring_checks
         WHERE device_id = ? AND user_id = ? AND status IN ('offline', 'error')
         ORDER BY checked_at DESC
         LIMIT 10`
      )
      .all(d.id, userId) as Array<{
      id: number;
      status: string;
      packet_loss: number;
      error_message: string | null;
      checked_at: string;
    }>;

    return {
      deviceId: d.id,
      name: d.name,
      host: d.host,
      currentStatus: d.current_status,
      lastCheckedAt: d.last_checked_at,
      lastSuccessAt: d.last_success_at,
      validChecks: validCountRow.cnt,
      invalidChecks: invalidCountRow.cnt,
      overallUptime: calcWindow(d.id, null),
      dailyUptime: calcWindow(d.id, dayCut),
      weeklyUptime: calcWindow(d.id, weekCut),
      monthlyUptime: calcWindow(d.id, monthCut),
      downtimeEvents: downtimeHistory.map((h) => ({
        id: h.id,
        status: h.status,
        packetLoss: h.packet_loss,
        errorMessage: h.error_message,
        checkedAt: h.checked_at,
      })),
    };
  });

  res.json({
    formula: 'Uptime (%) = (Successful valid monitoring checks / Total valid monitoring checks) x 100',
    note: 'Checks that fail due to invalid host validation or local probe errors (is_valid = 0) are excluded from the denominator and counted separately.',
    devices: items,
  });
});

// Alerts
apiRouter.get('/alerts', requireAuth, (req, res) => {
  const db = getDb();
  const userId = req.sessionCtx!.user.id;
  const severity = typeof req.query.severity === 'string' ? req.query.severity : 'all';
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId : 'all';
  const from = typeof req.query.from === 'string' ? req.query.from : '';
  const to = typeof req.query.to === 'string' ? req.query.to : '';

  const conditions = ['user_id = ?'];
  const params: Array<string | number> = [userId];

  if (severity !== 'all' && ['critical', 'warning', 'info'].includes(severity)) {
    conditions.push('severity = ?');
    params.push(severity);
  }
  if (status !== 'all' && ['active', 'acknowledged', 'resolved'].includes(status)) {
    conditions.push('status = ?');
    params.push(status);
  }
  if (deviceId !== 'all') {
    const did = parsePositiveId(deviceId);
    if (did) {
      conditions.push('device_id = ?');
      params.push(did);
    }
  }
  if (from && !Number.isNaN(Date.parse(from))) {
    conditions.push('created_at >= ?');
    params.push(new Date(from).toISOString());
  }
  if (to && !Number.isNaN(Date.parse(to))) {
    const end = new Date(to);
    if (to.length === 10) end.setUTCHours(23, 59, 59, 999);
    conditions.push('created_at <= ?');
    params.push(end.toISOString());
  }

  const alerts = db
    .prepare(`SELECT * FROM alerts WHERE ${conditions.join(' AND ')} ORDER BY created_at DESC LIMIT 200`)
    .all(...params) as unknown as AlertRow[];

  const devices = db
    .prepare('SELECT id, name FROM devices WHERE user_id = ? ORDER BY name ASC')
    .all(userId) as Array<{ id: number; name: string }>;

  res.json({
    alerts: alerts.map((a) => ({
      id: a.id,
      deviceId: a.device_id,
      deviceName: a.device_name,
      alertType: a.alert_type,
      severity: a.severity,
      title: a.title,
      description: a.description,
      responseMs: a.response_ms,
      packetLoss: a.packet_loss,
      status: a.status,
      createdAt: a.created_at,
      resolvedAt: a.resolved_at,
    })),
    devices,
  });
});

apiRouter.patch('/alerts/:id', requireAuth, requireCsrf, (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid alert ID.' });
    return;
  }
  const parsed = z.object({ status: z.enum(['acknowledged', 'resolved', 'active']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid alert status.' });
    return;
  }

  const db = getDb();
  const alert = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) as unknown as AlertRow | undefined;
  if (!alert) {
    res.status(404).json({ error: 'Alert not found.' });
    return;
  }
  if (alert.user_id !== req.sessionCtx!.user.id) {
    res.status(403).json({ error: 'You do not have permission to update this alert.' });
    return;
  }

  const resolvedAt = parsed.data.status === 'resolved' ? new Date().toISOString() : null;
  db.prepare('UPDATE alerts SET status = ?, resolved_at = ? WHERE id = ? AND user_id = ?').run(
    parsed.data.status,
    resolvedAt,
    id,
    req.sessionCtx!.user.id
  );
  res.json({ ok: true });
});

// Reports
const reportRequestSchema = z.object({
  title: z.string().min(2).max(120).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

function resolveReportRange(body: { from?: string; to?: string }) {
  const now = new Date();
  const end = body.to && !Number.isNaN(Date.parse(body.to)) ? new Date(body.to) : now;
  if (body.to && body.to.length === 10) end.setUTCHours(23, 59, 59, 999);
  const start =
    body.from && !Number.isNaN(Date.parse(body.from))
      ? new Date(body.from)
      : new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
  return { periodStart: start.toISOString(), periodEnd: end.toISOString() };
}

function toPublicReport(r: ReportRow) {
  return {
    id: r.id,
    title: r.title,
    format: r.format,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    deviceCount: r.device_count,
    avgUptime: r.avg_uptime,
    avgLatencyMs: r.avg_latency_ms,
    avgPacketLoss: r.avg_packet_loss,
    fileSizeBytes: r.file_size_bytes,
    createdAt: r.created_at,
  };
}

apiRouter.get('/reports', requireAuth, (req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM reports WHERE user_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(req.sessionCtx!.user.id) as unknown as ReportRow[];
  res.json({ reports: rows.map(toPublicReport) });
});

apiRouter.post('/reports/pdf', requireAuth, requireCsrf, async (req, res) => {
  const parsed = reportRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid report parameters.' });
    return;
  }
  const { periodStart, periodEnd } = resolveReportRange(parsed.data);
  const title = sanitizeText(parsed.data.title || 'Network Performance Report', 120);
  try {
    const report = await generatePdfReport(
      getDb(),
      req.sessionCtx!.user.id,
      req.sessionCtx!.user.email,
      title,
      periodStart,
      periodEnd
    );
    res.status(201).json({ report: toPublicReport(report) });
  } catch (err) {
    console.error('[pdf report] error:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Failed to generate PDF report.' });
  }
});

apiRouter.post('/reports/csv', requireAuth, requireCsrf, (req, res) => {
  const parsed = reportRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid report parameters.' });
    return;
  }
  const { periodStart, periodEnd } = resolveReportRange(parsed.data);
  const title = sanitizeText(parsed.data.title || 'Network Performance Export', 120);
  try {
    const report = generateCsvReport(
      getDb(),
      req.sessionCtx!.user.id,
      req.sessionCtx!.user.email,
      title,
      periodStart,
      periodEnd
    );
    res.status(201).json({ report: toPublicReport(report) });
  } catch (err) {
    console.error('[csv report] error:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Failed to generate CSV report.' });
  }
});

apiRouter.get('/reports/:id/download', requireAuth, (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid report ID.' });
    return;
  }
  const db = getDb();
  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as unknown as ReportRow | undefined;
  if (!report) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  if (report.user_id !== req.sessionCtx!.user.id) {
    logSecurityEvent(db, {
      userId: req.sessionCtx!.user.id,
      emailAttempt: req.sessionCtx!.user.email,
      eventType: 'unauthorized_report_download',
      severity: 'warning',
      details: `Blocked attempt to download report #${id} belonging to another user.`,
      ipAddress: getClientIp(req),
    });
    res.status(403).json({ error: 'You do not have permission to download this report.' });
    return;
  }

  const safePath = resolveSafeReportPath(report.file_name);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: 'Report file is no longer available on disk.' });
    return;
  }

  const downloadName = `${report.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'netwatch_report'}.${report.format}`;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'Content-Type',
    report.format === 'pdf' ? 'application/pdf' : 'text/csv; charset=utf-8'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
  fs.createReadStream(safePath).pipe(res);
});

apiRouter.delete('/reports/:id', requireAuth, requireCsrf, (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid report ID.' });
    return;
  }
  const db = getDb();
  const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(id) as unknown as ReportRow | undefined;
  if (!report) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  if (report.user_id !== req.sessionCtx!.user.id) {
    res.status(403).json({ error: 'You do not have permission to delete this report.' });
    return;
  }
  const safePath = resolveSafeReportPath(report.file_name);
  if (safePath && fs.existsSync(safePath)) {
    try {
      fs.unlinkSync(safePath);
    } catch {
      // Ignore unlink error if already removed
    }
  }
  db.prepare('DELETE FROM reports WHERE id = ? AND user_id = ?').run(id, req.sessionCtx!.user.id);
  res.json({ ok: true });
});

// Settings
apiRouter.get('/settings', requireAuth, (req, res) => {
  res.json({ user: toPublicUser(req.sessionCtx!.user), smtpConfigured: config.smtpConfigured });
});

apiRouter.put('/settings', requireAuth, requireCsrf, (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings.' });
    return;
  }

  const db = getDb();
  const u = req.sessionCtx!.user;
  const d = parsed.data;
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE users
    SET name = ?,
        default_interval_sec = ?,
        default_latency_threshold_ms = ?,
        alert_on_offline = ?,
        alert_on_latency = ?,
        alert_on_packet_loss = ?,
        alert_on_recovery = ?,
        theme = ?,
        updated_at = ?
    WHERE id = ?
  `).run(
    d.name !== undefined ? sanitizeText(d.name, 80) : u.name,
    d.defaultIntervalSec ?? u.default_interval_sec,
    d.defaultLatencyThresholdMs ?? u.default_latency_threshold_ms,
    d.alertOnOffline !== undefined ? (d.alertOnOffline ? 1 : 0) : u.alert_on_offline,
    d.alertOnLatency !== undefined ? (d.alertOnLatency ? 1 : 0) : u.alert_on_latency,
    d.alertOnPacketLoss !== undefined ? (d.alertOnPacketLoss ? 1 : 0) : u.alert_on_packet_loss,
    d.alertOnRecovery !== undefined ? (d.alertOnRecovery ? 1 : 0) : u.alert_on_recovery,
    d.theme ?? u.theme,
    now,
    u.id
  );

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(u.id) as unknown as UserRow;
  res.json({ user: toPublicUser(updated) });
});

// Admin-only endpoints (HTTP 403 for non-admin users)
apiRouter.get('/admin/overview', requireAuth, requireAdmin, (_req, res) => {
  const db = getDb();
  const users = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  const devices = db.prepare('SELECT COUNT(*) AS cnt FROM devices').get() as { cnt: number };
  const checks = db.prepare('SELECT COUNT(*) AS cnt FROM monitoring_checks').get() as { cnt: number };
  const alerts = db.prepare(`SELECT COUNT(*) AS cnt FROM alerts WHERE status = 'active'`).get() as { cnt: number };
  const failed24h = db
    .prepare(`SELECT COUNT(*) AS cnt FROM login_attempts WHERE success = 0 AND created_at >= ?`)
    .get(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()) as { cnt: number };

  res.json({
    totalUsers: users.cnt,
    totalDevices: devices.cnt,
    totalChecks: checks.cnt,
    activeAlerts: alerts.cnt,
    failedLogins24h: failed24h.cnt,
    scheduler: getSchedulerMeta(),
  });
});

apiRouter.get('/admin/users', requireAuth, requireAdmin, (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.created_at,
              (SELECT COUNT(*) FROM devices d WHERE d.user_id = u.id) AS device_count
       FROM users u
       ORDER BY u.created_at DESC`
    )
    .all() as Array<{
    id: number;
    name: string;
    email: string;
    role: 'admin' | 'user';
    created_at: string;
    device_count: number;
  }>;

  res.json({
    users: rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      deviceCount: r.device_count,
      createdAt: r.created_at,
    })),
  });
});

apiRouter.patch('/admin/users/:id/role', requireAuth, requireAdmin, requireCsrf, (req, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid user ID.' });
    return;
  }
  const parsed = z.object({ role: z.enum(['admin', 'user']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Role must be admin or user.' });
    return;
  }

  const db = getDb();
  const target = db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id) as
    | { id: number; email: string; role: string }
    | undefined;
  if (!target) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  if (target.role === 'admin' && parsed.data.role === 'user') {
    const adminCount = db.prepare(`SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'`).get() as { cnt: number };
    if (adminCount.cnt <= 1) {
      res.status(400).json({ error: 'Cannot remove administrator privileges from the last admin account.' });
      return;
    }
  }

  db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(
    parsed.data.role,
    new Date().toISOString(),
    id
  );

  logSecurityEvent(db, {
    userId: req.sessionCtx!.user.id,
    emailAttempt: req.sessionCtx!.user.email,
    eventType: 'admin_role_change',
    severity: 'warning',
    details: `Changed role of ${target.email} (#${target.id}) to ${parsed.data.role}.`,
    ipAddress: getClientIp(req),
  });

  res.json({ ok: true });
});

apiRouter.get('/admin/security-logs', requireAuth, requireAdmin, (req, res) => {
  const db = getDb();
  const severity = typeof req.query.severity === 'string' ? req.query.severity : 'all';
  const rows = (
    severity !== 'all' && ['info', 'warning', 'critical'].includes(severity)
      ? db
          .prepare('SELECT * FROM security_logs WHERE severity = ? ORDER BY created_at DESC LIMIT 150')
          .all(severity)
      : db.prepare('SELECT * FROM security_logs ORDER BY created_at DESC LIMIT 150').all()
  ) as Array<{
    id: number;
    user_id: number | null;
    email_attempt: string | null;
    event_type: string;
    severity: string;
    details: string;
    ip_address: string;
    created_at: string;
  }>;

  res.json({
    logs: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      emailAttempt: r.email_attempt,
      eventType: r.event_type,
      severity: r.severity,
      details: r.details,
      ipAddress: r.ip_address,
      createdAt: r.created_at,
    })),
  });
});

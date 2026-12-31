import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import type { Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  const expectedBuf = Buffer.from(hexKey, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, expectedBuf.length, {
    N: 16384,
    r: 8,
    p: 1,
  });
  if (expectedBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, derivedBuf);
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token: string): string {
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(token)
    .digest('hex');
}

export function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function resolveSafeReportPath(fileName: string): string | null {
  const baseName = path.basename(fileName);
  if (!baseName || baseName !== fileName || !/^[a-zA-Z0-9._-]+$/.test(baseName)) {
    return null;
  }
  const resolved = path.resolve(config.reportsDir, baseName);
  const baseDir = path.resolve(config.reportsDir);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

export function setSessionCookie(
  req: Request,
  res: Response,
  token: string,
  rememberMe: boolean
): void {
  const maxAge = rememberMe ? config.rememberMeDurationMs : config.sessionDurationMs;
  const secure = isHttpsRequest(req);
  res.cookie(config.sessionCookieName, token, {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    partitioned: secure,
    path: '/',
    maxAge,
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  res.clearCookie(config.sessionCookieName, {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    partitioned: secure,
    path: '/',
  });
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function isTrustedOrigin(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) {
    // Allow non-browser or same-origin calls only when custom CSRF header is also verified.
    return true;
  }
  try {
    const parsed = new URL(origin);
    if (config.allowedOrigins.includes(origin)) return true;
    const hostHeader = (req.headers['x-forwarded-host'] || req.headers.host || '')
      .toString()
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (hostHeader && parsed.host.toLowerCase() === hostHeader) return true;
    return false;
  } catch {
    return false;
  }
}

export function isPrivateOrBlockedIp(ip: string): { blocked: boolean; reason?: string } {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
      return { blocked: true, reason: 'Invalid IPv4 address.' };
    }
    const [a, b] = parts;
    if (a === 0) return { blocked: true, reason: 'Unspecified network address is not allowed.' };
    if (a === 127) return { blocked: true, reason: 'Loopback addresses cannot be monitored.' };
    if (a === 169 && b === 254) {
      return { blocked: true, reason: 'Link-local and metadata addresses cannot be monitored.' };
    }
    if (a === 10) return { blocked: true, reason: 'Private RFC1918 addresses cannot be probed from this hosted server.' };
    if (a === 172 && b >= 16 && b <= 31) {
      return { blocked: true, reason: 'Private RFC1918 addresses cannot be probed from this hosted server.' };
    }
    if (a === 192 && b === 168) {
      return { blocked: true, reason: 'Private RFC1918 addresses cannot be probed from this hosted server.' };
    }
    if (a >= 224) return { blocked: true, reason: 'Multicast and reserved addresses cannot be monitored.' };
    if (a === 100 && b >= 64 && b <= 127) {
      return { blocked: true, reason: 'Carrier-grade NAT addresses cannot be monitored.' };
    }
    return { blocked: false };
  }

  if (version === 6) {
    const normalized = ip.toLowerCase();
    if (normalized === '::' || normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') {
      return { blocked: true, reason: 'Loopback or unspecified IPv6 addresses cannot be monitored.' };
    }
    if (normalized.startsWith('fe80:') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return { blocked: true, reason: 'Link-local IPv6 addresses cannot be monitored.' };
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return { blocked: true, reason: 'Unique-local private IPv6 addresses cannot be monitored.' };
    }
    if (normalized.startsWith('ff')) {
      return { blocked: true, reason: 'Multicast IPv6 addresses cannot be monitored.' };
    }
    // Check IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
    if (normalized.startsWith('::ffff:')) {
      const v4 = normalized.slice(7);
      if (net.isIP(v4) === 4) {
        return isPrivateOrBlockedIp(v4);
      }
    }
    return { blocked: false };
  }

  return { blocked: true, reason: 'Unrecognized IP format.' };
}

const HOSTNAME_REGEX =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;

export function validateMonitorHost(rawHost: string): {
  valid: boolean;
  host: string;
  error?: string;
} {
  const host = rawHost.trim().toLowerCase();
  if (!host) {
    return { valid: false, host: '', error: 'IP address or hostname is required.' };
  }
  if (host.includes('://') || host.includes('/') || host.includes('?') || host.includes('#') || host.includes('@') || /\s/.test(host)) {
    return {
      valid: false,
      host: '',
      error: 'Enter only an IP address or domain hostname (no http://, paths, or ports).',
    };
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    return {
      valid: false,
      host: '',
      error: 'Internal, localhost, and cloud metadata hostnames cannot be monitored.',
    };
  }
  if (net.isIP(host) !== 0) {
    const check = isPrivateOrBlockedIp(host);
    if (check.blocked) {
      return { valid: false, host: '', error: check.reason };
    }
    return { valid: true, host };
  }
  if (!HOSTNAME_REGEX.test(host)) {
    return {
      valid: false,
      host: '',
      error: 'Invalid IP address or hostname format (examples: 1.1.1.1, 8.8.8.8, cloudflare.com).',
    };
  }
  return { valid: true, host };
}

export function logSecurityEvent(
  db: DatabaseSync,
  entry: {
    userId?: number | null;
    emailAttempt?: string | null;
    eventType: string;
    severity: 'info' | 'warning' | 'critical';
    details: string;
    ipAddress: string;
  }
): void {
  try {
    const stmt = db.prepare(`
      INSERT INTO security_logs (user_id, email_attempt, event_type, severity, details, ip_address, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      entry.userId ?? null,
      entry.emailAttempt ? entry.emailAttempt.slice(0, 120) : null,
      entry.eventType.slice(0, 64),
      entry.severity,
      entry.details.slice(0, 400),
      entry.ipAddress.slice(0, 64),
      new Date().toISOString()
    );
  } catch {
    // Do not interrupt request handling if audit logging encounters a transient error.
  }
}

export function recordLoginAttempt(
  db: DatabaseSync,
  ipAddress: string,
  email: string,
  success: boolean
): void {
  const stmt = db.prepare(`
    INSERT INTO login_attempts (ip_address, email, success, created_at)
    VALUES (?, ?, ?, ?)
  `);
  stmt.run(ipAddress, email.toLowerCase().slice(0, 120), success ? 1 : 0, new Date().toISOString());
}

export function checkLoginRateLimit(
  db: DatabaseSync,
  ipAddress: string,
  email: string
): { allowed: boolean; retryAfterMinutes: number } {
  const windowStart = new Date(Date.now() - config.loginWindowMinutes * 60 * 1000).toISOString();
  const byEmailIp = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM login_attempts
       WHERE ip_address = ? AND email = ? AND success = 0 AND created_at >= ?`
    )
    .get(ipAddress, email.toLowerCase(), windowStart) as { cnt: number };

  if (byEmailIp.cnt >= config.maxFailedPerEmailIp) {
    return { allowed: false, retryAfterMinutes: config.loginWindowMinutes };
  }

  const byIp = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM login_attempts
       WHERE ip_address = ? AND success = 0 AND created_at >= ?`
    )
    .get(ipAddress, windowStart) as { cnt: number };

  if (byIp.cnt >= config.maxFailedPerIp) {
    return { allowed: false, retryAfterMinutes: config.loginWindowMinutes };
  }

  return { allowed: true, retryAfterMinutes: 0 };
}

export function isStrongPassword(password: string): { ok: boolean; message?: string } {
  if (password.length < 8) {
    return { ok: false, message: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return { ok: false, message: 'Password must contain at least one letter and one number.' };
  }
  return { ok: true };
}

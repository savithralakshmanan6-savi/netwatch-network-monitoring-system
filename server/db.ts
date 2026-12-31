import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  fs.mkdirSync(config.reportsDir, { recursive: true });

  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  initSchema(db);
  dbInstance = db;
  return db;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin', 'user')),
      default_interval_sec INTEGER NOT NULL DEFAULT 60,
      default_latency_threshold_ms INTEGER NOT NULL DEFAULT 200,
      alert_on_offline INTEGER NOT NULL DEFAULT 1,
      alert_on_latency INTEGER NOT NULL DEFAULT 1,
      alert_on_packet_loss INTEGER NOT NULL DEFAULT 1,
      alert_on_recovery INTEGER NOT NULL DEFAULT 1,
      theme TEXT NOT NULL DEFAULT 'dark' CHECK(theme IN ('dark', 'light')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      csrf_token TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      remember_me INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      user_agent TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      host TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      interval_sec INTEGER NOT NULL DEFAULT 60,
      latency_threshold_ms INTEGER NOT NULL DEFAULT 200,
      current_status TEXT NOT NULL DEFAULT 'pending' CHECK(current_status IN ('online', 'slow', 'offline', 'pending')),
      last_response_ms REAL,
      last_packet_loss REAL,
      last_probe_method TEXT NOT NULL DEFAULT 'none' CHECK(last_probe_method IN ('icmp', 'tcp', 'none')),
      last_error TEXT,
      last_checked_at TEXT,
      last_success_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS monitoring_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('online', 'slow', 'offline', 'error')),
      response_ms REAL,
      min_ms REAL,
      max_ms REAL,
      jitter_ms REAL,
      packet_loss REAL NOT NULL DEFAULT 100,
      packets_sent INTEGER NOT NULL DEFAULT 0,
      packets_received INTEGER NOT NULL DEFAULT 0,
      probe_method TEXT NOT NULL CHECK(probe_method IN ('icmp', 'tcp', 'error')),
      error_message TEXT,
      is_valid INTEGER NOT NULL DEFAULT 1,
      checked_at TEXT NOT NULL,
      FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER,
      device_name TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      alert_type TEXT NOT NULL CHECK(alert_type IN ('high_latency', 'device_offline', 'packet_loss', 'device_recovered', 'check_failed')),
      severity TEXT NOT NULL CHECK(severity IN ('critical', 'warning', 'info')),
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      response_ms REAL,
      packet_loss REAL,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'acknowledged', 'resolved')),
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      FOREIGN KEY (device_id) REFERENCES devices(id) ON DELETE SET NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      format TEXT NOT NULL CHECK(format IN ('pdf', 'csv')),
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      device_count INTEGER NOT NULL DEFAULT 0,
      avg_uptime REAL,
      avg_latency_ms REAL,
      avg_packet_loss REAL,
      file_name TEXT NOT NULL,
      file_size_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS security_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      email_attempt TEXT,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('info', 'warning', 'critical')),
      details TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS login_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ip_address TEXT NOT NULL,
      email TEXT NOT NULL,
      success INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);
    CREATE INDEX IF NOT EXISTS idx_checks_device_time ON monitoring_checks(device_id, checked_at DESC);
    CREATE INDEX IF NOT EXISTS idx_checks_user_time ON monitoring_checks(user_id, checked_at DESC);
    CREATE INDEX IF NOT EXISTS idx_alerts_user_time ON alerts(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reports_user_time ON reports(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_security_logs_time ON security_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_login_attempts_time ON login_attempts(created_at DESC);
  `);
}

export interface UserRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  role: 'admin' | 'user';
  default_interval_sec: number;
  default_latency_threshold_ms: number;
  alert_on_offline: number;
  alert_on_latency: number;
  alert_on_packet_loss: number;
  alert_on_recovery: number;
  theme: 'dark' | 'light';
  created_at: string;
  updated_at: string;
}

export interface PublicUser {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'user';
  defaultIntervalSec: number;
  defaultLatencyThresholdMs: number;
  alertOnOffline: boolean;
  alertOnLatency: boolean;
  alertOnPacketLoss: boolean;
  alertOnRecovery: boolean;
  theme: 'dark' | 'light';
  createdAt: string;
}

export interface DeviceRow {
  id: number;
  user_id: number;
  name: string;
  host: string;
  description: string;
  interval_sec: number;
  latency_threshold_ms: number;
  current_status: 'online' | 'slow' | 'offline' | 'pending';
  last_response_ms: number | null;
  last_packet_loss: number | null;
  last_probe_method: 'icmp' | 'tcp' | 'none';
  last_error: string | null;
  last_checked_at: string | null;
  last_success_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MonitoringCheckRow {
  id: number;
  device_id: number;
  user_id: number;
  status: 'online' | 'slow' | 'offline' | 'error';
  response_ms: number | null;
  min_ms: number | null;
  max_ms: number | null;
  jitter_ms: number | null;
  packet_loss: number;
  packets_sent: number;
  packets_received: number;
  probe_method: 'icmp' | 'tcp' | 'error';
  error_message: string | null;
  is_valid: number;
  checked_at: string;
}

export interface AlertRow {
  id: number;
  device_id: number | null;
  device_name: string;
  user_id: number;
  alert_type: 'high_latency' | 'device_offline' | 'packet_loss' | 'device_recovered' | 'check_failed';
  severity: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  response_ms: number | null;
  packet_loss: number | null;
  status: 'active' | 'acknowledged' | 'resolved';
  created_at: string;
  resolved_at: string | null;
}

export interface ReportRow {
  id: number;
  user_id: number;
  title: string;
  format: 'pdf' | 'csv';
  period_start: string;
  period_end: string;
  device_count: number;
  avg_uptime: number | null;
  avg_latency_ms: number | null;
  avg_packet_loss: number | null;
  file_name: string;
  file_size_bytes: number;
  created_at: string;
}

export interface SessionContext {
  sessionId: number;
  user: UserRow;
  csrfToken: string;
  expiresAt: string;
}

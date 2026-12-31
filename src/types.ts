export type PageKey =
  | 'dashboard'
  | 'devices'
  | 'uptime'
  | 'analytics'
  | 'alerts'
  | 'history'
  | 'reports'
  | 'settings'
  | 'admin';

export interface User {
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

export interface Device {
  id: number;
  userId: number;
  name: string;
  host: string;
  description: string;
  intervalSec: number;
  latencyThresholdMs: number;
  currentStatus: 'online' | 'slow' | 'offline' | 'pending';
  lastResponseMs: number | null;
  lastPacketLoss: number | null;
  lastProbeMethod: 'icmp' | 'tcp' | 'none';
  lastError: string | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertItem {
  id: number;
  deviceId: number | null;
  deviceName: string;
  alertType: 'high_latency' | 'device_offline' | 'packet_loss' | 'device_recovered' | 'check_failed';
  severity: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  responseMs: number | null;
  packetLoss: number | null;
  status: 'active' | 'acknowledged' | 'resolved';
  createdAt: string;
  resolvedAt?: string | null;
}

export interface SchedulerMeta {
  tickIntervalSec: number;
  running: boolean;
  cycleInProgress: boolean;
  lastCycleAt: string | null;
}

export interface DashboardResponse {
  metrics: {
    totalDevices: number;
    onlineDevices: number;
    offlineDevices: number;
    slowDevices: number;
    pendingDevices: number;
    overallUptime: number | null;
    avgResponseMs: number | null;
    packetLoss: number | null;
    networkHealth: 'Healthy' | 'Warning' | 'Critical' | 'No data';
    lastCheckedAt: string | null;
  };
  scheduler: SchedulerMeta;
  devices: Device[];
  recentAlerts: AlertItem[];
  performanceSeries: Array<{
    timestamp: string;
    avgLatencyMs: number | null;
    packetLoss: number;
    checks: number;
  }>;
}

export interface HistoryItem {
  id: number;
  deviceId: number;
  deviceName: string;
  host: string;
  status: 'online' | 'slow' | 'offline' | 'error';
  responseMs: number | null;
  minMs: number | null;
  maxMs: number | null;
  jitterMs: number | null;
  packetLoss: number;
  packetsSent: number;
  packetsReceived: number;
  probeMethod: 'icmp' | 'tcp' | 'error';
  errorMessage: string | null;
  isValid: boolean;
  checkedAt: string;
}

export interface ReportItem {
  id: number;
  title: string;
  format: 'pdf' | 'csv';
  periodStart: string;
  periodEnd: string;
  deviceCount: number;
  avgUptime: number | null;
  avgLatencyMs: number | null;
  avgPacketLoss: number | null;
  fileSizeBytes: number;
  createdAt: string;
}

export interface UptimeDevice {
  deviceId: number;
  name: string;
  host: string;
  currentStatus: 'online' | 'slow' | 'offline' | 'pending';
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  validChecks: number;
  invalidChecks: number;
  overallUptime: number | null;
  dailyUptime: number | null;
  weeklyUptime: number | null;
  monthlyUptime: number | null;
  downtimeEvents: Array<{
    id: number;
    status: string;
    packetLoss: number;
    errorMessage: string | null;
    checkedAt: string;
  }>;
}

export interface SecurityLogItem {
  id: number;
  userId: number | null;
  emailAttempt: string | null;
  eventType: string;
  severity: 'info' | 'warning' | 'critical';
  details: string;
  ipAddress: string;
  createdAt: string;
}

export interface AdminUserItem {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'user';
  deviceCount: number;
  createdAt: string;
}

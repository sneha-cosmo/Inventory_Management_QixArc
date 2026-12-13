export type HealthState = 'connected' | 'disconnected' | 'connecting' | 'error' | 'not-configured' | 'unknown';

export interface MonitoredTool {
  name: string;
  description: string;
  classification: 'read-only' | 'write';
  registration: 'registered' | 'unregistered';
  availability: 'available' | 'permission-denied' | 'unverified' | 'disabled' | 'unsupported';
  permission?: string;
  reason?: string;
  rpc?: string;
}

export interface MonitorEvent {
  time: string;
  tool: string;
  outcome: 'success' | 'error';
  code?: string;
}

export interface MonitorStatus {
  schema: 1;
  server: { name: string; version: string } | null;
  transport: 'stdio';
  process: HealthState;
  protocol: HealthState;
  supabase: HealthState;
  claudeDesktop: 'unknown';
  checkedAt: string;
  lastSuccess: string | null;
  lastError: { at: string; code: string; message: string } | null;
  uptimeSeconds: number | null;
  registeredCount: number | null;
  readOnly: boolean | null;
  writeEnabled: boolean | null;
  authentication: 'staff-session' | 'not-configured' | 'unknown';
  tools: MonitoredTool[];
  journal: 'available' | 'empty' | 'unavailable';
  activity: MonitorEvent[];
  failures: { at: string; code: string; message: string }[];
}

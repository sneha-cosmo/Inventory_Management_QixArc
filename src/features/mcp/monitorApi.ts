import type { HealthState, MonitoredTool, MonitorStatus } from '../../../mcp-supabase/monitor-contract';

export const pairingPath = '/__invpredict_mcp/pair';
export const localDashboard = 'http://127.0.0.1:4317/#/mcp-connection';
const statusPath = '/__invpredict_mcp/status';
const states: HealthState[] = ['connected', 'disconnected', 'connecting', 'error', 'not-configured', 'unknown'];
const availability: MonitoredTool['availability'][] = ['available', 'permission-denied', 'unverified', 'disabled', 'unsupported'];
export type MonitorProblem = 'unavailable' | 'authentication' | 'forbidden' | 'timeout' | 'rate-limit' | 'incompatible';

export class MonitorRequestError extends Error {
  constructor(readonly problem: MonitorProblem) {
    super(problem);
  }
}

function isMonitorStatus(value: unknown): value is MonitorStatus {
  if (typeof value !== 'object' || value === null) return false;
  const status = value as Partial<MonitorStatus>;
  return status.schema === 1 && status.transport === 'stdio' &&
    [status.process, status.protocol, status.supabase, status.claudeDesktop].every(state => state && states.includes(state)) &&
    typeof status.checkedAt === 'string' && Number.isFinite(Date.parse(status.checkedAt)) &&
    (status.registeredCount === null || Number.isSafeInteger(status.registeredCount)) &&
    Array.isArray(status.tools) && status.tools.every(tool => tool && typeof tool.name === 'string' &&
      typeof tool.description === 'string' && ['read-only', 'write'].includes(tool.classification) &&
      ['registered', 'unregistered'].includes(tool.registration) && availability.includes(tool.availability)) &&
    Array.isArray(status.failures) && Array.isArray(status.activity);
}

export function isLocalMonitorOrigin(location: Pick<Location, 'protocol' | 'hostname'>) {
  return location.protocol === 'http:' && location.hostname === '127.0.0.1';
}

export async function fetchMonitorStatus(fresh: boolean, cancel: AbortSignal): Promise<MonitorStatus> {
  const timeout = AbortSignal.timeout(14_000);
  const response = await fetch(statusPath + (fresh ? '?fresh=1' : ''), {
    credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    signal: AbortSignal.any([timeout, cancel]),
    headers: { 'X-InvPredict-Monitor': '1' }
  }).catch(() => { throw new MonitorRequestError(timeout.aborted ? 'timeout' : 'unavailable'); });

  if (response.status === 401) throw new MonitorRequestError('authentication');
  if (response.status === 403) throw new MonitorRequestError('forbidden');
  if (response.status === 429) throw new MonitorRequestError('rate-limit');
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) {
    throw new MonitorRequestError('unavailable');
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!isMonitorStatus(payload)) throw new MonitorRequestError('incompatible');
  return payload;
}

export function filterTools(tools: readonly MonitoredTool[], search: string, type: string, status: string) {
  const query = search.trim().toLowerCase();
  return tools.filter(tool =>
    (type === 'all' || tool.classification === type) &&
    (status === 'all' || tool.availability === status) &&
    (tool.name.toLowerCase().includes(query) || tool.description.toLowerCase().includes(query)));
}

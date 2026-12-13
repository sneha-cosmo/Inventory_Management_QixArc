import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MonitoredTool } from '../mcp-supabase/monitor-contract';
import { fetchMonitorStatus, filterTools, isLocalMonitorOrigin } from '../src/features/mcp/monitorApi';

const tools: MonitoredTool[] = [
  { name: 'search_items', description: 'Search inventory', classification: 'read-only', registration: 'registered', availability: 'available' },
  { name: 'create_sale', description: 'Create a sale', classification: 'write', registration: 'unregistered', availability: 'disabled' }
];

afterEach(() => vi.unstubAllGlobals());

describe('MCP monitoring dashboard', () => {
  it('uses same-origin requests and recognizes only the local monitoring host', async () => {
    expect(isLocalMonitorOrigin({ protocol: 'https:', hostname: 'invpredict.example' })).toBe(false);
    expect(isLocalMonitorOrigin({ protocol: 'http:', hostname: '127.0.0.1' })).toBe(true);
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      schema: 1, transport: 'stdio', process: 'connected', protocol: 'connected', supabase: 'error',
      claudeDesktop: 'unknown', checkedAt: new Date().toISOString(), registeredCount: 1, tools, failures: [], activity: []
    }), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    const result = await fetchMonitorStatus(true, new AbortController().signal);
    expect(result.supabase).toBe('error');
    expect(result.claudeDesktop).toBe('unknown');
    expect(fetch).toHaveBeenCalledWith('/__invpredict_mcp/status?fresh=1', expect.objectContaining({
      credentials: 'same-origin', headers: { 'X-InvPredict-Monitor': '1' }
    }));
  });

  it.each([[401, 'authentication'], [403, 'forbidden'], [429, 'rate-limit'], [503, 'unavailable']] as const)(
    'handles HTTP %s as %s', async (status, problem) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status })));
      await expect(fetchMonitorStatus(false, new AbortController().signal)).rejects.toMatchObject({ problem });
    }
  );

  it('searches live names and descriptions and combines type and availability filters', () => {
    expect(filterTools(tools, ' inventory ', 'read-only', 'available')).toEqual([tools[0]]);
    expect(filterTools(tools, 'SALE', 'write', 'disabled')).toEqual([tools[1]]);
    expect(filterTools(tools, 'SALE', 'read-only', 'disabled')).toEqual([]);
  });
});

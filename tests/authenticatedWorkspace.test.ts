import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { fetchRemoteBusinessData } from '../src/lib/remote/remoteData';
import { isSupabasePublicKey } from '../src/lib/supabasePublicKey';
import { can, CANONICAL_ROLES, type UserLike } from '../src/rules/permissions';
import { canViewAuditHistory } from '../src/rules/auditAccess';
import { canReviewRiskInbox } from '../src/rules/riskInboxAccess';
import { visibleNavigation } from '../src/navigation/navigation';

describe('authenticated read-only workspace', () => {
  it.each(CANONICAL_ROLES)('preserves report access and blocks writes and audit overrides for %s', role => {
    const user: UserLike = { role, readOnlyWorkspace: true, permissions: { createOrders: true, deleteAuditLogs: true } };
    expect(can(user, 'viewReports')).toBe(true);
    expect(canViewAuditHistory(user)).toBe(role === 'admin');
    expect(canReviewRiskInbox(user)).toBe(false);
    for (const permission of ['createPO', 'createSO', 'receivePO', 'recordPayment', 'makeAdjustments', 'resetData'] as const) {
      expect(can(user, permission)).toBe(false);
    }
    const navigation = visibleNavigation(user).flatMap(group => group.items.map(item => item.id));
    expect(navigation).toContain('mcp-connection');
    expect(navigation.includes('audit-logs')).toBe(role === 'admin');
    expect(navigation.includes('data-backup')).toBe(role === 'admin');
  });

  it.each([true, false])('makes only GET requests and scopes audit reads (Admin=%s)', async includeAudit => {
    const tables: string[] = [];
    const client = createClient('http://127.0.0.1:4321', 'sb_publishable_fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        expect(init?.method).toBe('GET');
        expect(init?.signal?.aborted).toBe(false);
        tables.push(url.pathname.split('/').at(-1) ?? '');
        return Response.json([]);
      } }
    });
    const data = await fetchRemoteBusinessData(client, includeAudit, new AbortController().signal);
    expect(tables.includes('audit_logs')).toBe(includeAudit);
    expect(tables).toContain('stock_levels');
    expect(data.auditLogs).toEqual([]);
  });

  it('accepts only a publishable key or a legacy anon claim for the frontend', () => {
    const fixture = (role: string) => 'header.' + btoa(JSON.stringify({ role })) + '.signature';
    expect(isSupabasePublicKey('sb_publishable_fixture')).toBe(true);
    expect(isSupabasePublicKey(fixture('anon'))).toBe(true);
    expect(isSupabasePublicKey('sb_secret_fixture')).toBe(false);
    expect(isSupabasePublicKey(fixture('service_role'))).toBe(false);
  });
});

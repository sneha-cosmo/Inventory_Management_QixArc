import { createClient } from '@supabase/supabase-js';
import { CANONICAL_ROLES, can } from '../../src/rules/permissions.ts';

export const errorMessages = Object.freeze({
  NOT_CONFIGURED: 'Supabase staff authentication is not configured.',
  CONFIG_INVALID: 'Use a Supabase HTTPS URL, a publishable or anon key, and read-only mode.',
  DB_UNAVAILABLE: 'The Supabase request failed or timed out.',
  AUTH_FAILED: 'The configured staff sign-in or session was rejected.',
  ACCESS_DENIED: 'The authenticated staff account lacks the required access.',
  SCHEMA_UNAVAILABLE: 'A required Supabase table, view, or column is unavailable.',
  EVIDENCE_LIMIT: 'The evidence exceeds the safe query limit. Use a narrower scope.',
  INVALID_INPUT: 'The tool arguments failed validation.',
  INTERNAL: 'The MCP request could not be completed.',
});

export class ToolError extends Error {
  constructor(code) {
    super(errorMessages[code]);
    this.code = code;
  }
}

function configError(env) {
  if ((env.INVPREDICT_MCP_MODE ?? 'read-only') !== 'read-only') return 'CONFIG_INVALID';
  const { INVPREDICT_SUPABASE_URL: url, INVPREDICT_SUPABASE_KEY: key,
    INVPREDICT_STAFF_EMAIL: email, INVPREDICT_STAFF_PASSWORD: password } = env;
  if (!url || !key || !email || !password) return 'NOT_CONFIGURED';
  try {
    const endpoint = new URL(url);
    const isLoopback = endpoint.hostname === '127.0.0.1';
    if (!(endpoint.protocol === 'https:' || (isLoopback && endpoint.protocol === 'http:')) ||
        endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/') {
      return 'CONFIG_INVALID';
    }
    if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return null;
    const segments = key.split('.');
    const claims = JSON.parse(Buffer.from(segments[1], 'base64url').toString());
    if (segments.length === 3 && claims.role === 'anon') return null;
  } catch {
    return 'CONFIG_INVALID';
  }
  return 'CONFIG_INVALID';
}

function databaseCode(error, status) {
  if (status === 401) return 'AUTH_FAILED';
  if (status === 403 || error?.code === '42501') return 'ACCESS_DENIED';
  if (status === 404 || ['42703', '42P01', 'PGRST200', 'PGRST202', 'PGRST204', 'PGRST205'].includes(error?.code)) {
    return 'SCHEMA_UNAVAILABLE';
  }
  return 'DB_UNAVAILABLE';
}

export async function checked(query) {
  const result = await query;
  if (result.error) throw new ToolError(databaseCode(result.error, result.status));
  return result;
}

export function createDatabase(env = process.env) {
  const issue = configError(env);
  if (issue) return {
    configured: issue !== 'NOT_CONFIGURED',
    staff: async () => { throw new ToolError(issue); },
  };

  const client = createClient(env.INVPREDICT_SUPABASE_URL, env.INVPREDICT_SUPABASE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) => fetch(input, {
        ...init,
        redirect: 'error',
        signal: init?.signal
          ? AbortSignal.any([init.signal, AbortSignal.timeout(3_000)])
          : AbortSignal.timeout(3_000),
      }),
    },
  });

  let authentication;
  let recentAuthFailure;
  let retryAfter = 0;

  async function sessionUser() {
    if (recentAuthFailure && Date.now() < retryAfter) throw recentAuthFailure;
    // getSession refreshes an expiring in-memory session. Sign in only when needed.
    const current = await client.auth.getSession();
    if (current.data.session) return current.data.session.user.id;

    const { data, error } = await client.auth.signInWithPassword({
      email: env.INVPREDICT_STAFF_EMAIL,
      password: env.INVPREDICT_STAFF_PASSWORD,
    });
    if (error || !data.session) {
      const status = error?.status;
      recentAuthFailure = new ToolError(status >= 400 && status < 500 && status !== 429
        ? 'AUTH_FAILED' : 'DB_UNAVAILABLE');
      retryAfter = Date.now() + 15_000;
      throw recentAuthFailure;
    }
    recentAuthFailure = undefined;
    return data.session.user.id;
  }

  return {
    configured: true,
    async staff(required) {
      authentication ??= sessionUser().finally(() => { authentication = undefined; });
      const id = await authentication;
      const { data } = await checked(client.from('staff').select('role,permissions').eq('id', id).maybeSingle());
      if (!data || !CANONICAL_ROLES.includes(data.role) || (required && !required(data))) {
        throw new ToolError('ACCESS_DENIED');
      }
      return { client, user: data };
    },
  };
}

export const permissions = {
  reports: { label: 'View reports', check: user => can(user, 'viewReports') },
  financial: { label: 'View reports and financials', check: user => can(user, 'viewReports') && can(user, 'viewFinancials') },
  audit: { label: 'Manage audit logs', check: user => can(user, 'manageAuditLogs') },
  batch: { label: 'View reports or manage batches', check: user => can(user, 'viewReports') || can(user, 'manageBatches') },
};

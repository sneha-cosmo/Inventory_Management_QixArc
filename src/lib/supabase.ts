import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publicKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

/**
 * True when both env vars are present. When false the app runs exactly as before
 * (in-memory / IndexedDB demo mode) - no login screen, no network calls.
 */
export const supabaseConfigured = Boolean(url || publicKey);

export const supabase: SupabaseClient | null = url && publicKey
  ? createClient(url as string, publicKey as string, {
      auth: { persistSession: true, autoRefreshToken: true }
    })
  : null;

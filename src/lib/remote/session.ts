import { createContext, useContext } from 'react';
import type { Staff } from '../../types';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface RemoteSession {
  client: SupabaseClient;
  staff: Staff;
  signOut: () => Promise<void>;
}

/** null => demo mode (Supabase not configured): the app behaves exactly as before. */
export const RemoteSessionContext = createContext<RemoteSession | null>(null);
export const useRemoteSession = () => useContext(RemoteSessionContext);

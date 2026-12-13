import { Fragment, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { AlertCircle, ArrowRight, BarChart3, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, Package, ShoppingCart, Store } from 'lucide-react';
import { supabase, supabaseConfigured } from '../lib/supabase';
import { RemoteSessionContext, type RemoteSession } from '../lib/remote/session';
import { CANONICAL_ROLES, normalizeRole } from '../rules/permissions';
import type { Staff, StaffPermissions } from '../types';
import './AuthGate.css';

const features = [
  { Icon: Package, label: 'Real-Time Inventory Monitoring' },
  { Icon: Store, label: 'Warehouse & Stock Management' },
  { Icon: ShoppingCart, label: 'Sales & Purchase Management' },
  { Icon: BarChart3, label: 'Intelligent Analytics & Insights' }
];

/**
 * Wraps the app. When Supabase env vars are missing it is a no-op (demo mode).
 * Otherwise it requires a signed-in user with a row in public.staff.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  if (!supabaseConfigured) return <>{children}</>;
  if (!supabase) return <Screen><p role="alert">Supabase sign-in configuration is incomplete.</p></Screen>;
  return <GatedApp client={supabase}>{children}</GatedApp>;
}

function GatedApp({ client, children }: { client: SupabaseClient; children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);
  // undefined = loading, null = signed in but no staff row
  const [profile, setProfile] = useState<{ userId: string; staff: Staff | null }>();
  const userId = session?.user.id;

  useEffect(() => {
    let active = true;
    void client.auth.getSession().then(({ data }) => {
      if (active) setSession(data.session);
    }).catch(() => {
      if (active) setSession(null);
    }).finally(() => {
      if (active) setChecking(false);
    });
    const { data } = client.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, [client]);

  useEffect(() => {
    if (!userId) {
      setProfile(undefined);
      return;
    }
    const controller = new AbortController();
    async function loadStaff(subject: string) {
      const { data: { user }, error: authError } = await client.auth.getUser();
      if (authError || user?.id !== subject || controller.signal.aborted) return null;
      const { data, error } = await client.from('staff').select('id, name, role, permissions')
        .eq('id', subject).abortSignal(controller.signal).maybeSingle();
      if (error || !data || data.id !== subject) return null;
      const role = CANONICAL_ROLES.find(candidate => candidate === normalizeRole(String(data.role)));
      if (!role) return null;
      const permissions = Object.fromEntries(Object.entries(data.permissions ?? {})
        .filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')) as StaffPermissions;
      return { id: subject, name: String(data.name), email: user.email ?? '', role, permissions, readOnlyWorkspace: true };
    }
    void loadStaff(userId).catch(() => null).then(staff => {
      if (!controller.signal.aborted) setProfile({ userId, staff });
    });
    return () => controller.abort();
  }, [client, userId]);

  const value = useMemo<RemoteSession | null>(
    () =>
      userId && profile?.userId === userId && profile.staff
        ? { client, staff: profile.staff, signOut: async () => { await client.auth.signOut({ scope: 'local' }); } }
        : null,
    [client, userId, profile]
  );

  if (checking) return <Screen><p role="status">Checking session…</p></Screen>;
  if (!session) return <LoginForm client={client} />;
  if (profile?.userId !== userId) return <Screen><p role="status">Loading your role…</p></Screen>;
  if (!value) {
    return (
      <Screen>
        <p className="mb-3 font-medium">Could not verify an active staff role for this account.</p>
        <p className="mb-4 text-sm text-[var(--inv-muted)]">Check connectivity or confirm your staff access with an administrator.</p>
        <button className="inv-login-submit" onClick={() => void client.auth.signOut({ scope: 'local' })}>
          Sign out
        </button>
      </Screen>
    );
  }

  return (
    <RemoteSessionContext.Provider value={value}>
      <Fragment key={session.user.id}>{children}</Fragment>
    </RemoteSessionContext.Provider>
  );
}

function Screen({ children }: { children: ReactNode }) {
  return (
    <AuthLayout>
      <div className="inv-login-card text-center">{children}</div>
    </AuthLayout>
  );
}

function BrandMark() {
  return <span className="inv-brand-icon"><Package aria-hidden="true" /></span>;
}

function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main className="inv-shell inv-login">
      <div className="inv-login-auth">
        {children}
        <footer className="inv-login-footer"><Package aria-hidden="true" /> InvPredict</footer>
      </div>
      <section className="inv-login-brand" aria-label="About InvPredict">
        <div className="inv-login-art" aria-hidden="true">
          <div className="inv-login-art-tile"><Package /></div>
          <div className="inv-login-art-tile inv-login-art-tile-stock"><Store /></div>
          <div className="inv-login-art-tile inv-login-art-tile-chart"><BarChart3 /></div>
        </div>
        <div className="inv-login-brand-inner">
          <div className="inv-login-wordmark"><BrandMark /><span>InvPredict</span></div>
          <div className="inv-login-intro">
            <h2>Intelligent Inventory.<br /> <span>Smarter Decisions.</span></h2>
            <p>Manage inventory, monitor stock movements, track production costs and streamline business operations from one powerful workspace.</p>
            <ul className="inv-login-features" role="list">
              {features.map(({ Icon, label }) => (
                <li key={label}>
                  <span className="inv-login-feature-icon"><Icon aria-hidden="true" /></span>
                  {label}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </main>
  );
}

function LoginForm({ client }: { client: SupabaseClient }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: signInError } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (signInError) setError(signInError.message);
    setBusy(false);
  };

  return (
    <AuthLayout>
      <form className="inv-login-card inv-login-form" onSubmit={submit} aria-labelledby="inv-login-title">
        <header className="inv-login-card-header">
          <BrandMark />
          <h1 id="inv-login-title">Welcome back!</h1>
          <p>Sign in to your InvPredict workspace.</p>
        </header>

        <div className="inv-login-field">
          <label htmlFor="inv-login-email">Email address</label>
          <div className="inv-login-input">
            <Mail aria-hidden="true" />
            <input id="inv-login-email" name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false}
              placeholder="you@company.com" required value={email} aria-invalid={Boolean(emailError)}
              aria-describedby={emailError ? 'inv-login-email-error' : undefined}
              onInvalid={e => setEmailError(e.currentTarget.validationMessage)}
              onChange={e => { setEmail(e.target.value); setEmailError(''); }} />
          </div>
          {emailError && <p id="inv-login-email-error" className="inv-login-field-error">{emailError}</p>}
        </div>

        <div className="inv-login-field">
          <label htmlFor="inv-login-password">Password</label>
          <div className="inv-login-input">
            <LockKeyhole aria-hidden="true" />
            <input id="inv-login-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password"
              autoCapitalize="none" spellCheck={false} placeholder="Enter your password" required value={password}
              aria-invalid={Boolean(passwordError)} aria-describedby={passwordError ? 'inv-login-password-error' : undefined}
              onInvalid={e => setPasswordError(e.currentTarget.validationMessage)}
              onChange={e => { setPassword(e.target.value); setPasswordError(''); }} />
            <button className="inv-login-toggle" type="button" aria-controls="inv-login-password"
              aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(current => !current)}>
              {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          </div>
          {passwordError && <p id="inv-login-password-error" className="inv-login-field-error">{passwordError}</p>}
        </div>

        {error && <p role="alert" className="inv-login-error"><AlertCircle aria-hidden="true" />{error}</p>}
        <div className="inv-login-action">
          <button className="inv-login-submit" type="submit" disabled={busy}>
            {busy ? <><LoaderCircle className="inv-login-spinner" aria-hidden="true" /> Signing in…</> : <>Sign in <ArrowRight aria-hidden="true" /></>}
          </button>
          <span className="sr-only" role="status">{busy ? 'Signing in…' : ''}</span>
        </div>
      </form>
    </AuthLayout>
  );
}

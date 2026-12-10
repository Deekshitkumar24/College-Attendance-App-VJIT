'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { Role } from '@attendpro/shared';
import { AlertTriangle, Lock, LogOut, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react';
import { ApiError, apiRequest, type AuthMeResponse } from '../lib/api-client';

interface AppShellProps {
  title: string;
  subtitle: string;
  allowedRoles: readonly Role[];
  children: (auth: AuthMeResponse) => React.ReactNode;
}

const AUDIT_ELIGIBLE_ROLES = new Set<Role>(['MAIN_ADMIN', 'AUDITOR', 'PRINCIPAL', 'HOD']);

export function AppShell({ title, subtitle, allowedRoles, children }: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();

  const [state, setState] = useState<
    | { kind: 'loading' }
    | { kind: 'offline' }
    | { kind: 'error'; message: string }
    | { kind: 'unauthenticated' }
    | { kind: 'forbidden'; auth: AuthMeResponse }
    | { kind: 'ready'; auth: AuthMeResponse }
  >({ kind: 'loading' });

  const [isOnline, setIsOnline] = useState(true);
  const [switchingRole, setSwitchingRole] = useState(false);

  const loadSession = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const me = await apiRequest<AuthMeResponse>('/auth/me');
      if (!me.mfaSatisfied) {
        const nextParam = pathname ? `?next=${encodeURIComponent(pathname)}` : '';
        router.replace(`/login${nextParam}`);
        return;
      }
      if (!allowedRoles.includes(me.activeRole)) {
        setState({ kind: 'forbidden', auth: me });
        return;
      }
      setState({ kind: 'ready', auth: me });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'OFFLINE') {
          setState({ kind: 'offline' });
          return;
        }
        if (err.statusCode === 401) {
          setState({ kind: 'unauthenticated' });
          const nextParam = pathname ? `?next=${encodeURIComponent(pathname)}` : '';
          router.replace(`/login${nextParam}`);
          return;
        }
        setState({ kind: 'error', message: err.message });
        return;
      }
      setState({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to load session.',
      });
    }
  }, [allowedRoles, pathname, router]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setIsOnline(navigator.onLine);
      const onOnline = () => setIsOnline(true);
      const onOffline = () => setIsOnline(false);
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      void loadSession();
      return () => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      };
    }
    void loadSession();
  }, [loadSession]);

  const handleRoleSwitch = async (nextRole: Role) => {
    setSwitchingRole(true);
    try {
      const res = await apiRequest<{ activeRole: Role; redirectTo: string }>('/auth/role-switch', {
        method: 'POST',
        body: { role: nextRole },
      });
      router.push(res.redirectTo);
      router.refresh();
    } catch (err) {
      setState({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to switch active role.',
      });
    } finally {
      setSwitchingRole(false);
    }
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST', body: {} });
    } finally {
      router.replace('/login');
    }
  };

  if (state.kind === 'loading' || state.kind === 'unauthenticated') {
    return (
      <main id="main-content" className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-slate-700 bg-slate-900/90 p-6 text-slate-200"
        >
          Verifying workspace session and access scope…
        </div>
      </main>
    );
  }

  if (state.kind === 'offline') {
    return (
      <main id="main-content" className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <div
          role="alert"
          className="rounded-lg border border-amber-500/60 bg-amber-950/60 p-6 text-amber-100"
        >
          <div className="flex items-center gap-2 font-semibold">
            <WifiOff className="h-5 w-5 text-amber-300" aria-hidden="true" />
            <span>Offline — cannot verify active workspace session</span>
          </div>
          <p className="mt-2 text-sm text-amber-200">
            Check your network connection and select Retry.
          </p>
          <button
            type="button"
            onClick={() => void loadSession()}
            className="mt-4 inline-flex items-center gap-2 rounded-md border border-amber-400 bg-amber-900/70 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </div>
      </main>
    );
  }

  if (state.kind === 'error') {
    return (
      <main id="main-content" className="mx-auto max-w-5xl px-4 py-12 sm:px-6">
        <div
          role="alert"
          className="rounded-lg border border-rose-500/60 bg-rose-950/60 p-6 text-rose-100"
        >
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-5 w-5 text-rose-300" aria-hidden="true" />
            <span>Unable to verify workspace access</span>
          </div>
          <p className="mt-2 text-sm text-rose-200">{state.message}</p>
          <button
            type="button"
            onClick={() => void loadSession()}
            className="mt-4 inline-flex items-center gap-2 rounded-md border border-rose-400 bg-rose-900/70 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </div>
      </main>
    );
  }

  if (state.kind === 'forbidden') {
    return (
      <main id="main-content" className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
        <section
          aria-labelledby="access-denied-heading"
          className="rounded-xl border border-rose-500/50 bg-slate-900/95 p-8 text-slate-100 shadow-lg"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-rose-500/40 bg-rose-950/70 px-3 py-1 text-xs font-semibold text-rose-200">
            <Lock className="h-4 w-4 text-rose-300" aria-hidden="true" />
            <span>Role Boundary Enforced</span>
          </div>
          <h1 id="access-denied-heading" className="mt-4 text-2xl font-bold text-white">
            You do not have access to this page
          </h1>
          <p className="mt-2 text-sm text-slate-300">
            Signed in as <span className="font-semibold text-slate-100">{state.auth.user.fullName}</span> with active role{' '}
            <span className="font-mono font-semibold text-sky-300">{state.auth.activeRole}</span>. No workspace records are exposed on unauthorized routes.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href={state.auth.redirectTo}
              className="rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              Return to your workspace ({state.auth.redirectTo})
            </Link>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-md border border-slate-600 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800"
            >
              Sign out
            </button>
          </div>
        </section>
      </main>
    );
  }

  const { auth } = state;

  return (
    <div className="min-h-screen">
      <nav
        aria-label="Workspace navigation"
        className="border-b border-slate-800 bg-slate-900/95 px-4 py-3 sm:px-6"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href={auth.redirectTo}
              className="inline-flex items-center gap-2 text-base font-bold text-white hover:text-sky-300"
            >
              <ShieldCheck className="h-5 w-5 text-sky-400" aria-hidden="true" />
              <span>AttendPro</span>
            </Link>
            <span className="rounded-md border border-sky-500/40 bg-sky-950/60 px-2.5 py-0.5 font-mono text-xs font-semibold text-sky-200">
              {auth.activeRole}
            </span>
            <Link href={auth.redirectTo} className="text-sm text-slate-200 hover:text-white underline-offset-4 hover:underline">
              Home
            </Link>
            <Link href="/account/security" className="text-sm text-slate-200 hover:text-white underline-offset-4 hover:underline">
              Account & Security
            </Link>
            {AUDIT_ELIGIBLE_ROLES.has(auth.activeRole) && (
              <Link href="/audit" className="text-sm text-slate-200 hover:text-white underline-offset-4 hover:underline">
                Audit Log
              </Link>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {!isOnline && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-950 px-2 py-1 text-xs font-semibold text-amber-200">
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" /> Offline
              </span>
            )}
            <span className="text-xs text-slate-300">
              {auth.user.fullName} ({auth.user.institutionalId})
            </span>

            {auth.availableRoles.length > 1 && (
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <span>Role:</span>
                <select
                  aria-label="Switch active role"
                  value={auth.activeRole}
                  disabled={switchingRole}
                  onChange={(e) => void handleRoleSwitch(e.target.value as Role)}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-semibold text-slate-100"
                >
                  {auth.availableRoles.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign out
            </button>
          </div>
        </div>
      </nav>

      <main id="main-content" className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <header className="mb-8 border-b border-slate-800 pb-5">
          <h1 className="text-2xl font-bold tracking-tight text-white">{title}</h1>
          <p className="mt-1 text-sm text-slate-300">{subtitle}</p>
        </header>

        {children(auth)}
      </main>
    </div>
  );
}

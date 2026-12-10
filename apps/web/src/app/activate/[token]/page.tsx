'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { CheckCircle2, KeyRound } from 'lucide-react';
import { apiRequest } from '../../../lib/api-client';

export default function ActivateAccountPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === 'string' ? params.token : '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ institutionalId: string; mfaRecommended: boolean } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ institutionalId: string; mfaRecommended: boolean }>(
        `/auth/activate/${encodeURIComponent(token)}`,
        {
          method: 'POST',
          body: { password },
        },
      );
      setDone(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Activation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main-content" className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="rounded-xl border border-slate-800 bg-slate-900/95 p-6 shadow-xl sm:p-8">
        <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/40 bg-sky-950/60 px-3 py-1 text-xs font-semibold text-sky-200">
          <KeyRound className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <span>72-Hour Single-Use Account Activation</span>
        </div>
        <h1 className="mt-3 text-2xl font-bold text-white">Set Your AttendPro Password</h1>

        {error && (
          <div role="alert" className="mt-4 rounded-md border border-rose-500/60 bg-rose-950/60 p-3 text-sm text-rose-100">
            {error}
          </div>
        )}

        {done ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-md border border-emerald-500/50 bg-emerald-950/50 p-4 text-sm text-emerald-100">
              <CheckCircle2 className="mr-1 inline h-4 w-4 text-emerald-300" aria-hidden="true" />
              Account <span className="font-mono font-semibold">{done.institutionalId}</span> is now active.
              {done.mfaRecommended && (
                <p className="mt-2 text-xs text-emerald-200">
                  Note: TOTP MFA is required or recommended for your role after sign-in.
                </p>
              )}
            </div>
            <Link
              href="/login"
              className="block w-full rounded-md bg-sky-500 px-4 py-2.5 text-center text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              Continue to Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            <p className="text-xs text-slate-300">
              Minimum 10 characters. Known breached or common passwords are blocked automatically.
            </p>
            <div>
              <label htmlFor="activate-password" className="block text-sm font-medium text-slate-200">
                New Password
              </label>
              <input
                id="activate-password"
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label htmlFor="activate-confirm" className="block text-sm font-medium text-slate-200">
                Confirm Password
              </label>
              <input
                id="activate-confirm"
                type="password"
                required
                minLength={10}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
            >
              {busy ? 'Activating…' : 'Activate Account'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

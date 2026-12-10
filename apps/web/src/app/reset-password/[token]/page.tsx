'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { apiRequest } from '../../../lib/api-client';

export default function ResetPasswordPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === 'string' ? params.token : '';

  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiRequest('/auth/reset-password', {
        method: 'POST',
        body: { token, newPassword },
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main-content" className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="rounded-xl border border-slate-800 bg-slate-900/95 p-6 shadow-xl sm:p-8">
        <h1 className="text-2xl font-bold text-white">Choose a New Password</h1>

        {error && (
          <div role="alert" className="mt-4 rounded-md border border-rose-500/60 bg-rose-950/60 p-3 text-sm text-rose-100">
            {error}
          </div>
        )}

        {done ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-md border border-emerald-500/50 bg-emerald-950/50 p-4 text-sm text-emerald-100">
              Password updated and all prior sessions have been revoked.
            </div>
            <Link
              href="/login"
              className="block w-full rounded-md bg-sky-500 px-4 py-2.5 text-center text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              Sign in with New Password
            </Link>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            <div>
              <label htmlFor="reset-password" className="block text-sm font-medium text-slate-200">
                New Password (min 10 chars)
              </label>
              <input
                id="reset-password"
                type="password"
                required
                minLength={10}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label htmlFor="reset-confirm" className="block text-sm font-medium text-slate-200">
                Confirm New Password
              </label>
              <input
                id="reset-confirm"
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
              className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              {busy ? 'Resetting…' : 'Update Password'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}

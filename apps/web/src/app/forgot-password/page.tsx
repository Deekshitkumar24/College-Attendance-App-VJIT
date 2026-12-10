'use client';

import Link from 'next/link';
import { useState } from 'react';
import { apiRequest } from '../../lib/api-client';

export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ message: string }>('/auth/forgot-password', {
        method: 'POST',
        body: { identifier },
      });
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main-content" className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="rounded-xl border border-slate-800 bg-slate-900/95 p-6 shadow-xl sm:p-8">
        <h1 className="text-2xl font-bold text-white">Reset Your Password</h1>
        <p className="mt-1 text-sm text-slate-300">
          Enter your institutional ID or email. If eligible, a single-use reset link valid for 30 minutes will be emailed.
        </p>

        {error && (
          <div role="alert" className="mt-4 rounded-md border border-rose-500/60 bg-rose-950/60 p-3 text-sm text-rose-100">
            {error}
          </div>
        )}

        {message ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-md border border-sky-500/40 bg-sky-950/50 p-4 text-sm text-sky-100">
              {message}
            </div>
            <Link href="/login" className="block text-center text-sm text-sky-300 hover:underline">
              Back to Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            <div>
              <label htmlFor="forgot-identifier" className="block text-sm font-medium text-slate-200">
                Institutional ID or Email
              </label>
              <input
                id="forgot-identifier"
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              {busy ? 'Submitting…' : 'Send Reset Instructions'}
            </button>
            <div className="text-center">
              <Link href="/login" className="text-xs text-slate-400 hover:text-slate-200">
                Return to Sign In
              </Link>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}

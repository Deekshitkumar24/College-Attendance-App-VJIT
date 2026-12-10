'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { isSafeReturnPath } from '@attendpro/domain';
import type { Role } from '@attendpro/shared';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { ApiError, apiRequest, type AuthMeResponse } from '../../lib/api-client';

type Mode = 'password' | 'otp' | 'mfa-verify' | 'mfa-setup' | 'mfa-recovery-codes';

interface LoginResponse {
  status: 'AUTHENTICATED' | 'MFA_REQUIRED';
  mfaEnrolled: boolean;
  activeRole: Role;
  availableRoles: Role[];
  redirectTo: string;
}

interface MfaSetupResponse {
  secretBase32: string;
  otpauthUri: string;
  qrDataUrl: string;
}

export function LoginPortalClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawNext = searchParams.get('next');

  const [mode, setMode] = useState<Mode>('password');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [otpIdentifier, setOtpIdentifier] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);

  const [mfaCode, setMfaCode] = useState('');
  const [pendingRedirect, setPendingRedirect] = useState('/admin');
  const [setupData, setSetupData] = useState<MfaSetupResponse | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const navigateAfterAuth = (roleHome: string) => {
    const dest = isSafeReturnPath(rawNext) ? rawNext : roleHome;
    router.replace(dest);
  };

  useEffect(() => {
    // Check if caller already has an active or pending-MFA session
    let active = true;
    apiRequest<AuthMeResponse>('/auth/me')
      .then((me) => {
        if (!active) return;
        if (me.mfaSatisfied) {
          navigateAfterAuth(me.redirectTo);
        } else {
          setPendingRedirect(me.redirectTo);
          setMode(me.mfaEnabled ? 'mfa-verify' : 'mfa-setup');
        }
      })
      .catch(() => {
        // Not signed in yet; remain on login screen
      });
    return () => {
      active = false;
    };
  }, []);

  const loadMfaSetup = async () => {
    setBusy(true);
    setError(null);
    try {
      const setup = await apiRequest<MfaSetupResponse>('/auth/mfa/setup', {
        method: 'POST',
        body: {},
      });
      setSetupData(setup);
      setMode('mfa-setup');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start MFA enrolment.');
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<LoginResponse>('/auth/login', {
        method: 'POST',
        body: { identifier, password },
      });
      setPendingRedirect(res.redirectTo);
      if (res.status === 'MFA_REQUIRED') {
        if (res.mfaEnrolled) {
          setMode('mfa-verify');
        } else {
          await loadMfaSetup();
        }
        return;
      }
      navigateAfterAuth(res.redirectTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleMfaVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ status: string; redirectTo: string }>('/auth/mfa/verify', {
        method: 'POST',
        body: { code: mfaCode },
      });
      navigateAfterAuth(res.redirectTo || pendingRedirect);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleMfaEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ recoveryCodes: string[]; redirectTo: string }>(
        '/auth/mfa/enable',
        {
          method: 'POST',
          body: { code: mfaCode },
        },
      );
      setPendingRedirect(res.redirectTo);
      setRecoveryCodes(res.recoveryCodes);
      setMode('mfa-recovery-codes');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify authenticator setup code.');
    } finally {
      setBusy(false);
    }
  };

  const handleOtpRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ message: string; channelNote: string }>('/auth/otp/request', {
        method: 'POST',
        body: { identifier: otpIdentifier },
      });
      setOtpRequested(true);
      setOtpNotice(`${res.message} ${res.channelNote}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request one-time code.');
    } finally {
      setBusy(false);
    }
  };

  const handleOtpVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ redirectTo: string }>('/auth/otp/verify', {
        method: 'POST',
        body: { identifier: otpIdentifier, code: otpCode },
      });
      navigateAfterAuth(res.redirectTo);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Code verification failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main-content" className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="rounded-xl border border-slate-800 bg-slate-900/95 p-6 shadow-xl sm:p-8">
        <div className="mb-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/40 bg-sky-950/60 px-3 py-1 text-xs font-semibold text-sky-200">
            <ShieldCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <span>AttendPro Unified Sign-In</span>
          </div>
          <h1 className="mt-3 text-2xl font-bold text-white">Sign in to AttendPro</h1>
          <p className="mt-1 text-sm text-slate-300">
            Single institutional portal for administrators, principal, HODs, faculty, exam cell, auditors, and students.
          </p>
        </div>

        {(mode === 'password' || mode === 'otp') && (
          <div className="mb-6 grid grid-cols-2 gap-2 rounded-lg border border-slate-800 bg-slate-950 p-1" role="tablist" aria-label="Sign-in method">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'password'}
              onClick={() => {
                setMode('password');
                setError(null);
              }}
              className={`rounded-md px-3 py-2 text-xs font-semibold transition ${
                mode === 'password' ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Password Sign-In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'otp'}
              onClick={() => {
                setMode('otp');
                setError(null);
              }}
              className={`rounded-md px-3 py-2 text-xs font-semibold transition ${
                mode === 'otp' ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Student 6-Digit Code
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-rose-500/60 bg-rose-950/70 px-4 py-3 text-sm text-rose-100"
          >
            {error}
          </div>
        )}

        {mode === 'password' && (
          <form onSubmit={(e) => void handlePasswordSubmit(e)} className="space-y-4">
            <div>
              <label htmlFor="login-identifier" className="block text-sm font-medium text-slate-200">
                Institutional ID or Email
              </label>
              <input
                id="login-identifier"
                name="identifier"
                type="text"
                autoComplete="username"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                placeholder="e.g. FAC-001 or user@college.edu"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm font-medium text-slate-200">
                Password
              </label>
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
            >
              {busy ? 'Signing in…' : 'Sign in'}
            </button>

            <div className="flex items-center justify-between pt-2 text-xs text-slate-300">
              <Link href="/forgot-password" className="text-sky-300 hover:underline">
                Forgot password?
              </Link>
              <Link href="/" className="text-slate-400 hover:text-slate-200">
                System status
              </Link>
            </div>
          </form>
        )}

        {mode === 'otp' && (
          <div className="space-y-4">
            <form onSubmit={(e) => void handleOtpRequest(e)} className="space-y-4">
              <div>
                <label htmlFor="otp-identifier" className="block text-sm font-medium text-slate-200">
                  Student Institutional ID or Email
                </label>
                <input
                  id="otp-identifier"
                  type="text"
                  required
                  value={otpIdentifier}
                  onChange={(e) => setOtpIdentifier(e.target.value)}
                  className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-md border border-sky-400 bg-sky-950/70 px-4 py-2 text-sm font-semibold text-sky-100 hover:bg-sky-900 disabled:opacity-60"
              >
                {busy ? 'Sending code…' : 'Send 6-Digit Email Code (Dev Mailpit)'}
              </button>
            </form>

            {otpNotice && (
              <div className="rounded-md border border-sky-500/40 bg-sky-950/50 p-3 text-xs text-sky-100">
                {otpNotice}
              </div>
            )}

            {otpRequested && (
              <form onSubmit={(e) => void handleOtpVerify(e)} className="space-y-3 border-t border-slate-800 pt-4">
                <div>
                  <label htmlFor="otp-code" className="block text-sm font-medium text-slate-200">
                    6-Digit Verification Code
                  </label>
                  <input
                    id="otp-code"
                    type="text"
                    inputMode="numeric"
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="123456"
                    className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
                >
                  Verify & Sign in
                </button>
              </form>
            )}
          </div>
        )}

        {mode === 'mfa-verify' && (
          <form onSubmit={(e) => void handleMfaVerify(e)} className="space-y-4">
            <div className="rounded-md border border-amber-500/40 bg-amber-950/40 p-3 text-xs text-amber-100">
              <KeyRound className="mr-1 inline h-4 w-4 text-amber-300" aria-hidden="true" />
              Multi-factor authentication is required for this account or role. Enter your 6-digit authenticator code or a single-use recovery code.
            </div>
            <div>
              <label htmlFor="mfa-verify-code" className="block text-sm font-medium text-slate-200">
                Authenticator or Recovery Code
              </label>
              <input
                id="mfa-verify-code"
                type="text"
                required
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="6-digit code or XXXX-XXXX-XXXX"
                className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              {busy ? 'Verifying…' : 'Verify & Continue'}
            </button>
          </form>
        )}

        {mode === 'mfa-setup' && (
          <div className="space-y-4">
            <div className="rounded-md border border-amber-500/40 bg-amber-950/40 p-3 text-xs text-amber-100">
              Your active role requires TOTP MFA before workspace access. Scan the QR code or enter the secret in your authenticator app.
            </div>
            {setupData ? (
              <>
                <div className="flex justify-center rounded-lg bg-white p-3">
                  <img src={setupData.qrDataUrl} alt="TOTP MFA provisioning QR code" className="h-44 w-44" />
                </div>
                <p className="rounded bg-slate-950 p-2 font-mono text-xs text-slate-200 break-all">
                  Secret: {setupData.secretBase32}
                </p>
                <form onSubmit={(e) => void handleMfaEnable(e)} className="space-y-3">
                  <div>
                    <label htmlFor="mfa-enable-code" className="block text-sm font-medium text-slate-200">
                      Confirm 6-Digit Authenticator Code
                    </label>
                    <input
                      id="mfa-enable-code"
                      type="text"
                      required
                      value={mfaCode}
                      onChange={(e) => setMfaCode(e.target.value)}
                      className="mt-1.5 w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
                  >
                    Enable MFA & Generate Recovery Codes
                  </button>
                </form>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void loadMfaSetup()}
                className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950"
              >
                Begin MFA Enrolment
              </button>
            )}
          </div>
        )}

        {mode === 'mfa-recovery-codes' && (
          <div className="space-y-4">
            <div className="rounded-md border border-emerald-500/50 bg-emerald-950/50 p-4 text-sm text-emerald-100">
              MFA enabled! Save these 10 single-use recovery codes securely. They will not be shown again.
            </div>
            <ul className="grid grid-cols-2 gap-2 rounded-md border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-100">
              {recoveryCodes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => navigateAfterAuth(pendingRedirect)}
              className="w-full rounded-md bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              I saved these codes — Continue to Workspace
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

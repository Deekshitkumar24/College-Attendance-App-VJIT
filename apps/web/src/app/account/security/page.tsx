'use client';

import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '../../../components/app-shell';
import { ALL_ROLES } from '@attendpro/domain';
import { apiRequest } from '../../../lib/api-client';

interface SessionItem {
  id: string;
  activeRole: string;
  clientSummary: string;
  mfaVerifiedAt: string | null;
  lastSeenAt: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
  createdAt: string;
  current: boolean;
}

export default function AccountSecurityPage() {
  return (
    <AppShell
      title="Account Security & Sessions"
      subtitle="Manage your password, TOTP multi-factor authentication, single-use recovery codes, and active sign-in sessions."
      allowedRoles={ALL_ROLES}
    >
      {(auth) => <SecurityContent mfaEnabled={auth.mfaEnabled} />}
    </AppShell>
  );
}

function SecurityContent({ mfaEnabled }: { mfaEnabled: boolean }) {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [mfaSetup, setMfaSetup] = useState<{
    secretBase32: string;
    qrDataUrl: string;
  } | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [isMfaOn, setIsMfaOn] = useState(mfaEnabled);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      const data = await apiRequest<SessionItem[]>('/auth/sessions');
      setSessions(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load active sessions.');
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiRequest('/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setNotice('Password updated. All other device sessions were signed out.');
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password change failed.');
    }
  };

  const handleStartMfaSetup = async () => {
    setError(null);
    try {
      const setup = await apiRequest<{ secretBase32: string; qrDataUrl: string }>('/auth/mfa/setup', {
        method: 'POST',
        body: {},
      });
      setMfaSetup(setup);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start MFA setup.');
    }
  };

  const handleEnableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ recoveryCodes: string[] }>('/auth/mfa/enable', {
        method: 'POST',
        body: { code: mfaCode },
      });
      setRecoveryCodes(res.recoveryCodes);
      setIsMfaOn(true);
      setMfaSetup(null);
      setMfaCode('');
      setNotice('TOTP MFA enabled. Store your 10 recovery codes securely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid TOTP verification code.');
    }
  };

  const handleRegenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const res = await apiRequest<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes/regenerate', {
        method: 'POST',
        body: { code: mfaCode },
      });
      setRecoveryCodes(res.recoveryCodes);
      setMfaCode('');
      setNotice('Generated 10 new single-use recovery codes (previous codes revoked).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not regenerate recovery codes.');
    }
  };

  const handleDisableMfa = async () => {
    setError(null);
    try {
      await apiRequest('/auth/mfa/disable', {
        method: 'POST',
        body: { code: mfaCode },
      });
      setIsMfaOn(false);
      setRecoveryCodes([]);
      setMfaCode('');
      setNotice('TOTP MFA disabled.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disable MFA.');
    }
  };

  const handleRevokeSession = async (id: string) => {
    await apiRequest(`/auth/sessions/${id}`, { method: 'DELETE' });
    await loadSessions();
  };

  const handleLogoutOthers = async () => {
    const res = await apiRequest<{ revokedCount: number }>('/auth/logout-others', {
      method: 'POST',
      body: {},
    });
    setNotice(`Signed out ${res.revokedCount} other session(s).`);
    await loadSessions();
  };

  return (
    <div className="space-y-8">
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-500/50 bg-emerald-950/60 p-4 text-sm text-emerald-100">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-rose-500/50 bg-rose-950/60 p-4 text-sm text-rose-100">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="chg-pw-heading" className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
          <h2 id="chg-pw-heading" className="text-lg font-semibold text-white">
            Change Password
          </h2>
          <form onSubmit={(e) => void handleChangePassword(e)} className="mt-4 space-y-4">
            <div>
              <label htmlFor="sec-cur-pw" className="block text-sm text-slate-200">
                Current Password
              </label>
              <input
                id="sec-cur-pw"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label htmlFor="sec-new-pw" className="block text-sm text-slate-200">
                New Password (min 10 chars)
              </label>
              <input
                id="sec-new-pw"
                type="password"
                required
                minLength={10}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <button
              type="submit"
              className="rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              Update Password
            </button>
          </form>
        </section>

        <section aria-labelledby="mfa-mgmt-heading" className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
          <h2 id="mfa-mgmt-heading" className="text-lg font-semibold text-white">
            Two-Factor Authentication (TOTP)
          </h2>
          <p className="mt-1 text-xs text-slate-300">
            Status: <span className="font-semibold text-sky-300">{isMfaOn ? 'Enabled' : 'Disabled'}</span>
          </p>

          {!isMfaOn && !mfaSetup && (
            <button
              type="button"
              onClick={() => void handleStartMfaSetup()}
              className="mt-4 rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              Set Up Authenticator App
            </button>
          )}

          {mfaSetup && (
            <form onSubmit={(e) => void handleEnableMfa(e)} className="mt-4 space-y-3">
              <div className="inline-block rounded bg-white p-2">
                <img src={mfaSetup.qrDataUrl} alt="TOTP Authenticator QR Code" className="h-36 w-36" />
              </div>
              <p className="font-mono text-xs text-slate-300 break-all">Secret: {mfaSetup.secretBase32}</p>
              <div>
                <label htmlFor="sec-enable-totp" className="block text-sm text-slate-200">
                  6-Digit Verification Code
                </label>
                <input
                  id="sec-enable-totp"
                  type="text"
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                />
              </div>
              <button
                type="submit"
                className="rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950"
              >
                Confirm & Enable MFA
              </button>
            </form>
          )}

          {isMfaOn && (
            <form onSubmit={(e) => void handleRegenerateCodes(e)} className="mt-4 space-y-3">
              <div>
                <label htmlFor="sec-mfa-code" className="block text-sm text-slate-200">
                  Current 6-Digit Authenticator Code
                </label>
                <input
                  id="sec-mfa-code"
                  type="text"
                  required
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className="rounded-md bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950"
                >
                  Regenerate 10 Recovery Codes
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisableMfa()}
                  className="rounded-md border border-rose-500/60 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-950"
                >
                  Disable MFA
                </button>
              </div>
            </form>
          )}

          {recoveryCodes.length > 0 && (
            <div className="mt-4 rounded-md border border-emerald-500/40 bg-slate-950 p-3">
              <p className="text-xs font-semibold text-emerald-300">Single-Use Recovery Codes (Save Now):</p>
              <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs text-slate-100">
                {recoveryCodes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      <section aria-labelledby="sessions-heading" className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="sessions-heading" className="text-lg font-semibold text-white">
            Active Sessions
          </h2>
          <button
            type="button"
            onClick={() => void handleLogoutOthers()}
            className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700"
          >
            Sign out all other sessions
          </button>
        </div>

        {loadingSessions ? (
          <p className="mt-4 text-sm text-slate-300">Loading active sessions…</p>
        ) : sessions.length === 0 ? (
          <p className="mt-4 text-sm text-slate-400">No active sessions recorded.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs text-slate-200">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-4">Role</th>
                  <th className="py-2 pr-4">Client</th>
                  <th className="py-2 pr-4">Last Seen</th>
                  <th className="py-2 pr-4">Idle Timeout</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} className="border-b border-slate-800/60">
                    <td className="py-2.5 pr-4 font-mono">
                      {s.activeRole} {s.current ? '(Current)' : ''}
                    </td>
                    <td className="py-2.5 pr-4">{s.clientSummary}</td>
                    <td className="py-2.5 pr-4">{new Date(s.lastSeenAt).toLocaleString()}</td>
                    <td className="py-2.5 pr-4">{new Date(s.idleExpiresAt).toLocaleString()}</td>
                    <td className="py-2.5">
                      {!s.current && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeSession(s.id)}
                          className="rounded border border-rose-500/50 px-2 py-1 text-rose-200 hover:bg-rose-950"
                        >
                          Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

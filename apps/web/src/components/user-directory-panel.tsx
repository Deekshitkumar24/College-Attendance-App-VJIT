'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Role, ScopeType } from '@attendpro/shared';
import { apiRequest, type AuthMeResponse } from '../lib/api-client';

interface DirectoryUser {
  id: string;
  institutionalId: string;
  fullName: string;
  emailMasked: string | null;
  status: string;
  mfaEnabled: boolean;
  roleAssignments: Array<{
    id: string;
    role: Role;
    scopeType: ScopeType;
    scopeId: string | null;
    validTo: string | null;
    reason: string | null;
  }>;
}

export function UserDirectoryPanel({ auth }: { auth: AuthMeResponse }) {
  const isHod = auth.activeRole === 'HOD';
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [institutionalId, setInstitutionalId] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>(isHod ? 'FACULTY' : 'HOD');
  const [scopeType, setScopeType] = useState<ScopeType>(isHod ? 'DEPARTMENT' : 'INSTITUTION');
  const [scopeId, setScopeId] = useState('');
  const [tempDays, setTempDays] = useState('');
  const [reason, setReason] = useState('');

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await apiRequest<DirectoryUser[]>('/users');
      setUsers(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load directory.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const validTo =
        tempDays && Number(tempDays) > 0
          ? new Date(Date.now() + Number(tempDays) * 86_400_000).toISOString()
          : undefined;
      await apiRequest('/users/invite', {
        method: 'POST',
        body: {
          institutionalId,
          fullName,
          email,
          assignments: [
            {
              role,
              scopeType,
              ...(scopeId.trim() ? { scopeId: scopeId.trim() } : {}),
              ...(validTo ? { validTo } : {}),
              ...(reason.trim() ? { reason: reason.trim() } : {}),
            },
          ],
        },
      });
      setInstitutionalId('');
      setFullName('');
      setEmail('');
      setTempDays('');
      setReason('');
      setNotice('Invitation created and queued via MailService (72-hour single-use link).');
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invitation failed.');
    }
  };

  const handleResend = async (userId: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/users/${userId}/resend-invite`, { method: 'POST', body: {} });
      setNotice('New activation link issued; prior link invalidated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend invitation.');
    }
  };

  const handleStatusChange = async (userId: string, action: 'suspend' | 'deactivate' | 'reactivate') => {
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/users/${userId}/${action}`, {
        method: 'POST',
        body: { reason: `Administrative ${action} requested from M1 portal` },
      });
      setNotice(`Account ${action} completed with immediate session revocation.`);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} account.`);
    }
  };

  return (
    <div className="space-y-8">
      {notice && (
        <div role="status" className="rounded-md border border-emerald-500/50 bg-emerald-950/50 p-4 text-sm text-emerald-100">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-md border border-rose-500/50 bg-rose-950/60 p-4 text-sm text-rose-100">
          {error}
        </div>
      )}

      <section aria-labelledby="invite-heading" className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
        <h2 id="invite-heading" className="text-lg font-semibold text-white">
          Invite User & Assign Scoped Role
        </h2>
        <p className="mt-1 text-xs text-slate-300">
          {isHod
            ? 'Department HOD scope enforced server-side and by forced PostgreSQL RLS (FACULTY / INCHARGE in own department only).'
            : 'Institution Main Admin can invite users across all M1 roles and scopes.'}
        </p>

        <form onSubmit={(e) => void handleInvite(e)} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="inv-id" className="block text-xs font-medium text-slate-200">
              Institutional ID
            </label>
            <input
              id="inv-id"
              required
              value={institutionalId}
              onChange={(e) => setInstitutionalId(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="inv-name" className="block text-xs font-medium text-slate-200">
              Full Name
            </label>
            <input
              id="inv-name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="inv-email" className="block text-xs font-medium text-slate-200">
              Email Address
            </label>
            <input
              id="inv-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="inv-role" className="block text-xs font-medium text-slate-200">
              Role
            </label>
            <select
              id="inv-role"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              {isHod ? (
                <>
                  <option value="FACULTY">FACULTY</option>
                  <option value="INCHARGE">INCHARGE</option>
                </>
              ) : (
                <>
                  <option value="HOD">HOD</option>
                  <option value="PRINCIPAL">PRINCIPAL</option>
                  <option value="INCHARGE">INCHARGE</option>
                  <option value="FACULTY">FACULTY</option>
                  <option value="STUDENT">STUDENT</option>
                  <option value="EXAM_CELL">EXAM_CELL</option>
                  <option value="AUDITOR">AUDITOR</option>
                  <option value="MAIN_ADMIN">MAIN_ADMIN</option>
                </>
              )}
            </select>
          </div>
          <div>
            <label htmlFor="inv-scope-type" className="block text-xs font-medium text-slate-200">
              Scope Type
            </label>
            <select
              id="inv-scope-type"
              value={scopeType}
              onChange={(e) => setScopeType(e.target.value as ScopeType)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              {isHod ? (
                <option value="DEPARTMENT">DEPARTMENT</option>
              ) : (
                <>
                  <option value="INSTITUTION">INSTITUTION</option>
                  <option value="DEPARTMENT">DEPARTMENT</option>
                  <option value="SELF">SELF</option>
                </>
              )}
            </select>
          </div>
          <div>
            <label htmlFor="inv-scope-id" className="block text-xs font-medium text-slate-200">
              Scope UUID (required for Department)
            </label>
            <input
              id="inv-scope-id"
              value={scopeId}
              onChange={(e) => setScopeId(e.target.value)}
              placeholder="UUID (optional for Institution)"
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
            />
          </div>
          <div>
            <label htmlFor="inv-temp-days" className="block text-xs font-medium text-slate-200">
              Temporary Duration Days (optional, max 180)
            </label>
            <input
              id="inv-temp-days"
              type="number"
              min={1}
              max={180}
              value={tempDays}
              onChange={(e) => setTempDays(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="inv-reason" className="block text-xs font-medium text-slate-200">
              Assignment Reason (required for temporary assignments)
            </label>
            <input
              id="inv-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              className="w-full rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
            >
              Send 72-Hour Invitation
            </button>
          </div>
        </form>
      </section>

      <section aria-labelledby="directory-heading" className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
        <div className="flex items-center justify-between gap-4">
          <h2 id="directory-heading" className="text-lg font-semibold text-white">
            Scoped Directory ({users.length})
          </h2>
          <button
            type="button"
            onClick={() => void loadUsers()}
            className="rounded border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700"
          >
            Refresh
          </button>
        </div>

        {loading ? (
          <p className="mt-4 text-sm text-slate-300">Loading directory…</p>
        ) : users.length === 0 ? (
          <p className="mt-4 text-sm text-slate-400">No scoped accounts found.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs text-slate-200">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-4">ID</th>
                  <th className="py-2 pr-4">Name</th>
                  <th className="py-2 pr-4">Masked Email</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Roles</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-b border-slate-800/60">
                    <td className="py-2.5 pr-4 font-mono font-semibold">{u.institutionalId}</td>
                    <td className="py-2.5 pr-4">{u.fullName}</td>
                    <td className="py-2.5 pr-4 font-mono">{u.emailMasked ?? '—'}</td>
                    <td className="py-2.5 pr-4 font-semibold">{u.status}</td>
                    <td className="py-2.5 pr-4">
                      {u.roleAssignments.map((a) => `${a.role}(${a.scopeType})`).join(', ')}
                    </td>
                    <td className="flex flex-wrap gap-1.5 py-2.5">
                      {u.status === 'INVITED' && (
                        <button
                          type="button"
                          onClick={() => void handleResend(u.id)}
                          className="rounded border border-sky-500/50 px-2 py-1 text-sky-200 hover:bg-sky-950"
                        >
                          Resend Invite
                        </button>
                      )}
                      {u.id !== auth.user.id && u.status === 'ACTIVE' && (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(u.id, 'suspend')}
                          className="rounded border border-amber-500/50 px-2 py-1 text-amber-200 hover:bg-amber-950"
                        >
                          Suspend
                        </button>
                      )}
                      {u.id !== auth.user.id && u.status !== 'ACTIVE' && u.status !== 'INVITED' && (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(u.id, 'reactivate')}
                          className="rounded border border-emerald-500/50 px-2 py-1 text-emerald-200 hover:bg-emerald-950"
                        >
                          Reactivate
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

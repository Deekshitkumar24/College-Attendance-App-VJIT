'use client';

import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '../../components/app-shell';
import { API_BASE, apiRequest } from '../../lib/api-client';

interface AuditRow {
  id: string;
  action: string;
  actorRole: string | null;
  entityType: string;
  entityId: string;
  scopeDepartmentId: string | null;
  reason: string | null;
  correlationId: string;
  createdAt: string;
  actor: { institutionalId: string; fullName: string } | null;
}

export default function AuditViewerPage() {
  return (
    <AppShell
      title="Audit Event Explorer (Read-Only)"
      subtitle="Append-only institutional and department audit stream enforced by PostgreSQL row-level security and immutability triggers."
      allowedRoles={['MAIN_ADMIN', 'AUDITOR', 'PRINCIPAL', 'HOD']}
    >
      {() => <AuditExplorer />}
    </AppShell>
  );
}

function AuditExplorer() {
  const [items, setItems] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [actionFilter, setActionFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAudits = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: '50' });
      if (actionFilter.trim()) {
        qs.set('action', actionFilter.trim());
      }
      const res = await apiRequest<{ items: AuditRow[]; total: number }>(
        `/audit-events?${qs.toString()}`,
      );
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit events.');
    } finally {
      setLoading(false);
    }
  }, [actionFilter]);

  useEffect(() => {
    void loadAudits();
  }, [loadAudits]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/90 p-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadAudits();
          }}
          className="flex flex-wrap items-end gap-3"
        >
          <div>
            <label htmlFor="audit-action-filter" className="block text-xs font-medium text-slate-200">
              Filter by Exact Action
            </label>
            <input
              id="audit-action-filter"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              placeholder="e.g. auth.login_succeeded"
              className="mt-1 rounded border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
            />
          </div>
          <button
            type="submit"
            className="rounded-md bg-sky-500 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-sky-400"
          >
            Apply Filter
          </button>
        </form>

        <a
          href={`${API_BASE}/api/v1/audit-events/export?limit=100`}
          className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700"
        >
          Export CSV
        </a>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-rose-500/50 bg-rose-950/60 p-4 text-sm text-rose-100">
          {error}
        </div>
      )}

      {loading ? (
        <p className="text-sm text-slate-300">Loading audit events…</p>
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-slate-800 bg-slate-900/90 p-6 text-sm text-slate-400">
          No audit events matched your scope and filter.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/90 p-5">
          <p className="mb-3 text-xs text-slate-400">
            Showing {items.length} of {total} scoped audit events.
          </p>
          <table className="w-full border-collapse text-left text-xs text-slate-200">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2 pr-4">Timestamp</th>
                <th className="py-2 pr-4">Action</th>
                <th className="py-2 pr-4">Actor</th>
                <th className="py-2 pr-4">Entity</th>
                <th className="py-2">Reason</th>
              </tr>
            </thead>
            <tbody>
              {items.map((ev) => (
                <tr key={ev.id} className="border-b border-slate-800/60">
                  <td className="py-2 pr-4 whitespace-nowrap">{new Date(ev.createdAt).toLocaleString()}</td>
                  <td className="py-2 pr-4 font-mono text-sky-300">{ev.action}</td>
                  <td className="py-2 pr-4">
                    {ev.actor ? `${ev.actor.institutionalId} (${ev.actorRole ?? ''})` : 'SYSTEM'}
                  </td>
                  <td className="py-2 pr-4 font-mono">
                    {ev.entityType}:{ev.entityId.slice(0, 8)}
                  </td>
                  <td className="py-2">{ev.reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

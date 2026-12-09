'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, ServerCrash, Table } from 'lucide-react';
import { HealthResponseSchema, type DependencyHealth, type HealthResponse } from '@attendpro/shared';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'loaded'; data: HealthResponse };

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';

const DEPENDENCY_LABELS: Array<{ key: keyof HealthResponse['dependencies']; label: string }> = [
  { key: 'database', label: 'PostgreSQL 16 (Database)' },
  { key: 'storage', label: 'Local Storage (.local-storage/)' },
  { key: 'redis', label: 'Redis / Memurai Developer' },
  { key: 'mailpit', label: 'Mailpit SMTP (Local Mail)' },
];

function StatusBadge({ status }: { status: DependencyHealth['status'] }) {
  if (status === 'up') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-950/70 px-2.5 py-0.5 text-xs font-semibold text-emerald-200">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
        UP
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-950/70 px-2.5 py-0.5 text-xs font-semibold text-rose-200">
      <AlertCircle className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
      DOWN
    </span>
  );
}

export function HealthStatusPanel() {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [showTable, setShowTable] = useState(false);

  const fetchHealth = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      const response = await fetch(`${API_BASE}/api/v1/health`, {
        cache: 'no-store',
      });
      const json: unknown = await response.json();
      const parsed = HealthResponseSchema.safeParse(json);
      if (!parsed.success) {
        setState({
          kind: 'error',
          message: 'Health endpoint returned an unexpected response shape.',
        });
        return;
      }
      setState({ kind: 'loaded', data: parsed.data });
    } catch (error) {
      setState({
        kind: 'error',
        message:
          error instanceof Error
            ? `Cannot reach API health endpoint at ${API_BASE}/api/v1/health (${error.message}). Start the API with "pnpm dev" and retry.`
            : 'Cannot reach API health endpoint.',
      });
    }
  }, []);

  useEffect(() => {
    void fetchHealth();
  }, [fetchHealth]);

  return (
    <section
      aria-labelledby="health-heading"
      className="rounded-xl border border-slate-700/80 bg-[#121a28] p-6 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 id="health-heading" className="text-lg font-semibold text-slate-100">
            System Health &amp; Service Readiness
          </h2>
          <p className="mt-1 text-sm text-slate-300">
            Live status from <code className="rounded bg-slate-800 px-1.5 py-0.5 text-xs">/api/v1/health</code>.
            Every dependency check runs against the live local environment.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowTable((prev) => !prev)}
            aria-pressed={showTable}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-600 bg-slate-800 px-3.5 py-2 text-sm font-medium text-slate-100 hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <Table className="h-4 w-4" aria-hidden="true" />
            {showTable ? 'Show card view' : 'Show data table'}
          </button>

          <button
            type="button"
            onClick={() => void fetchHealth()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-sky-500/50 bg-sky-950/70 px-3.5 py-2 text-sm font-medium text-sky-100 hover:bg-sky-900/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {state.kind === 'loading' && (
        <div role="status" className="py-8 text-sm text-slate-300">
          Checking PostgreSQL, Redis/Memurai, Mailpit, and local storage...
        </div>
      )}

      {state.kind === 'error' && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-3 rounded-lg border border-rose-500/50 bg-rose-950/60 p-4 text-sm text-rose-100"
        >
          <ServerCrash className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" aria-hidden="true" />
          <div>
            <p className="font-semibold">API health check unavailable</p>
            <p className="mt-1 text-rose-200">{state.message}</p>
          </div>
        </div>
      )}

      {state.kind === 'loaded' && (
        <div className="mt-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-700/80 bg-[#182336] px-4 py-3">
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium text-slate-300">Overall status:</span>
              <span
                data-testid="overall-health-status"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-wide ${
                  state.data.status === 'ok'
                    ? 'border-emerald-500/50 bg-emerald-950/70 text-emerald-200'
                    : state.data.status === 'degraded'
                      ? 'border-amber-500/50 bg-amber-950/70 text-amber-200'
                      : 'border-rose-500/50 bg-rose-950/70 text-rose-200'
                }`}
              >
                {state.data.status}
              </span>
            </div>
            <div className="text-xs text-slate-300">
              Environment: <strong className="text-slate-100">{state.data.environment}</strong> ·
              Demo seed in DB:{' '}
              <strong className="text-slate-100">
                {state.data.demoSeedLoaded ? 'Loaded' : 'Not loaded'}
              </strong>{' '}
              · Last checked:{' '}
              <time dateTime={state.data.timestamp}>
                {new Date(state.data.timestamp).toLocaleTimeString()}
              </time>
            </div>
          </div>

          {!showTable ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {DEPENDENCY_LABELS.map(({ key, label }) => {
                const dep = state.data.dependencies[key];
                return (
                  <div
                    key={key}
                    data-testid={`dep-card-${key}`}
                    className="rounded-lg border border-slate-700/70 bg-[#182336] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-slate-100">{label}</h3>
                      <StatusBadge status={dep.status} />
                    </div>
                    <p className="mt-2 text-xs text-slate-300">{dep.detail}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      Latency: {dep.latencyMs !== null ? `${dep.latencyMs} ms` : 'N/A'}
                    </p>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-700/70">
              <table className="w-full text-left text-sm">
                <thead className="bg-[#182336] text-xs uppercase text-slate-300">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Dependency
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Latency
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Detail
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 bg-[#121a28]">
                  {DEPENDENCY_LABELS.map(({ key, label }) => {
                    const dep = state.data.dependencies[key];
                    return (
                      <tr key={key}>
                        <td className="px-4 py-3 font-medium text-slate-100">{label}</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={dep.status} />
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          {dep.latencyMs !== null ? `${dep.latencyMs} ms` : 'N/A'}
                        </td>
                        <td className="px-4 py-3 text-slate-300">{dep.detail}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}


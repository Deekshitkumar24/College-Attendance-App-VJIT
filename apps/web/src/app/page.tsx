import Link from 'next/link';
import { ShieldCheck } from 'lucide-react';
import { HealthStatusPanel } from '../components/health-status-panel';

export default function HomePage() {
  return (
    <main id="main-content" className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <header className="mb-8 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/40 bg-sky-950/60 px-3 py-1 text-xs font-semibold text-sky-200">
            <ShieldCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
            <span>Milestone M1 · Identity, RBAC & System Health</span>
          </div>
          <Link
            href="/login"
            className="inline-flex items-center rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400"
          >
            Sign in to Portal
          </Link>
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-slate-50">AttendPro</h1>
        <p className="max-w-2xl text-base text-slate-300">
          Institutional attendance platform for 8,000+ users. M0/M1 verifies native services,
          forced PostgreSQL row-level security, unified role sign-in, and append-only auditing.
        </p>
      </header>

      <HealthStatusPanel />
    </main>
  );
}


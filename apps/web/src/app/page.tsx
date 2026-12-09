import { ShieldCheck } from 'lucide-react';
import { HealthStatusPanel } from '../components/health-status-panel';

export default function HomePage() {
  return (
    <main id="main-content" className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <header className="mb-8 space-y-3">
        <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/40 bg-sky-950/60 px-3 py-1 text-xs font-semibold text-sky-200">
          <ShieldCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
          <span>Milestone M0 · Bootstrap Verification</span>
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-slate-50">AttendPro</h1>
        <p className="max-w-2xl text-base text-slate-300">
          Institutional attendance platform for 8,000+ users. M0 verifies the monorepo stack,
          native Windows dependencies (without Docker), real-data guards, and live API health.
        </p>
      </header>

      <HealthStatusPanel />
    </main>
  );
}


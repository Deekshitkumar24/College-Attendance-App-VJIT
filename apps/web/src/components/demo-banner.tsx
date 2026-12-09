import { AlertTriangle } from 'lucide-react';
import { shouldShowDemoBanner } from '@attendpro/domain';

interface DemoBannerProps {
  appEnv: string;
  demoSeedLoaded: boolean;
}

export function DemoBanner({ appEnv, demoSeedLoaded }: DemoBannerProps) {
  if (!shouldShowDemoBanner(appEnv, demoSeedLoaded)) {
    return null;
  }

  return (
    <div
      role="status"
      aria-label="Demo data environment notice"
      data-testid="demo-data-banner"
      className="border-b border-amber-500/40 bg-amber-950/70 px-4 py-2 text-sm text-amber-100"
    >
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-medium">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <span>
            DEMO DATA — Non-production environment ({appEnv}). Synthetic data only; no real student
            or staff records.
          </span>
        </div>
        <span className="rounded border border-amber-400/50 bg-amber-900/60 px-2 py-0.5 text-xs font-semibold tracking-wide text-amber-200">
          GUARD-03
        </span>
      </div>
    </div>
  );
}


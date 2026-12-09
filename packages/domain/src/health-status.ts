import type { DependencyHealth, OverallHealthState } from '@attendpro/shared';

export interface CoreAndSupportingDependencies {
  database: DependencyHealth;
  storage: DependencyHealth;
  redis: DependencyHealth;
  mailpit: DependencyHealth;
}

/**
 * Pure domain aggregation of dependency checks:
 * - 'down' if core database or storage is unavailable
 * - 'degraded' if core services are up but supporting local services (redis/mailpit) are down
 * - 'ok' when all dependencies are up
 */
export function evaluateOverallHealth(deps: CoreAndSupportingDependencies): OverallHealthState {
  if (deps.database.status === 'down' || deps.storage.status === 'down') {
    return 'down';
  }
  if (deps.redis.status === 'down' || deps.mailpit.status === 'down') {
    return 'degraded';
  }
  return 'ok';
}

export function shouldShowDemoBanner(appEnv: string, demoSeedLoaded: boolean): boolean {
  const normalized = appEnv.trim().toLowerCase();
  if (normalized === 'production') {
    return false;
  }
  return demoSeedLoaded || normalized !== 'production';
}


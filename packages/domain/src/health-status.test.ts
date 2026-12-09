import { describe, expect, it } from 'vitest';
import { evaluateOverallHealth, shouldShowDemoBanner } from './health-status.js';

describe('evaluateOverallHealth', () => {
  const up = { status: 'up' as const, latencyMs: 2, detail: 'connected' };
  const down = { status: 'down' as const, latencyMs: null, detail: 'unreachable' };

  it('returns ok when every dependency is up', () => {
    expect(
      evaluateOverallHealth({
        database: up,
        storage: up,
        redis: up,
        mailpit: up,
      }),
    ).toBe('ok');
  });

  it('returns degraded when redis or mailpit is down while database and storage are up', () => {
    expect(
      evaluateOverallHealth({
        database: up,
        storage: up,
        redis: down,
        mailpit: up,
      }),
    ).toBe('degraded');
    expect(
      evaluateOverallHealth({
        database: up,
        storage: up,
        redis: up,
        mailpit: down,
      }),
    ).toBe('degraded');
  });

  it('returns down when database or storage is down', () => {
    expect(
      evaluateOverallHealth({
        database: down,
        storage: up,
        redis: up,
        mailpit: up,
      }),
    ).toBe('down');
    expect(
      evaluateOverallHealth({
        database: up,
        storage: down,
        redis: up,
        mailpit: up,
      }),
    ).toBe('down');
  });
});

describe('shouldShowDemoBanner', () => {
  it('never shows banner in production', () => {
    expect(shouldShowDemoBanner('production', true)).toBe(false);
    expect(shouldShowDemoBanner('production', false)).toBe(false);
  });

  it('shows banner in non-production environments', () => {
    expect(shouldShowDemoBanner('development', true)).toBe(true);
    expect(shouldShowDemoBanner('development', false)).toBe(true);
    expect(shouldShowDemoBanner('staging', true)).toBe(true);
  });
});


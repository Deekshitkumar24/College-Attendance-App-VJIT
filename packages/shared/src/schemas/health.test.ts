import { describe, expect, it } from 'vitest';
import { HealthResponseSchema, WorkerHealthResponseSchema } from './health.js';

describe('Health schemas', () => {
  it('validates a complete API health payload', () => {
    const parsed = HealthResponseSchema.safeParse({
      service: 'attendpro-api',
      status: 'degraded',
      environment: 'development',
      demoSeedLoaded: true,
      timestamp: new Date().toISOString(),
      dependencies: {
        database: { status: 'up', latencyMs: 3, detail: 'ok' },
        redis: { status: 'down', latencyMs: null, detail: 'missing' },
        mailpit: { status: 'down', latencyMs: null, detail: 'missing' },
        storage: { status: 'up', latencyMs: 1, detail: 'ok' },
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an invalid worker health status', () => {
    const parsed = WorkerHealthResponseSchema.safeParse({
      service: 'attendpro-worker',
      status: 'unknown',
      environment: 'development',
      timestamp: new Date().toISOString(),
      dependencies: {
        redis: { status: 'up', latencyMs: 1, detail: 'ok' },
        database: { status: 'up', latencyMs: 1, detail: 'ok' },
      },
    });
    expect(parsed.success).toBe(false);
  });
});


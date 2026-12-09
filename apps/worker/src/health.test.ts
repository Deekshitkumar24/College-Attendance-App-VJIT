import { describe, expect, it } from 'vitest';
import { buildWorkerHealthResponse } from './health.js';

describe('buildWorkerHealthResponse', () => {
  const up = { status: 'up' as const, latencyMs: 1, detail: 'ok' };
  const down = { status: 'down' as const, latencyMs: null, detail: 'down' };

  it('reports ok when both database and redis are up', () => {
    const res = buildWorkerHealthResponse({ database: up, redis: up }, 'development');
    expect(res.status).toBe('ok');
    expect(res.service).toBe('attendpro-worker');
  });

  it('reports degraded when redis is down but database is up', () => {
    const res = buildWorkerHealthResponse({ database: up, redis: down }, 'development');
    expect(res.status).toBe('degraded');
  });

  it('reports down when database is down', () => {
    const res = buildWorkerHealthResponse({ database: down, redis: up }, 'development');
    expect(res.status).toBe('down');
  });
});


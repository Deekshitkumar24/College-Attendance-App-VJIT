import { type DbClientHandle } from '@attendpro/db';
import type { DependencyHealth, WorkerHealthResponse } from '@attendpro/shared';
import { Redis } from 'ioredis';

export interface WorkerDependencyChecks {
  redis: DependencyHealth;
  database: DependencyHealth;
}

export function buildWorkerHealthResponse(
  checks: WorkerDependencyChecks,
  appEnv: string,
): WorkerHealthResponse {
  const status =
    checks.database.status === 'down'
      ? 'down'
      : checks.redis.status === 'down'
        ? 'degraded'
        : 'ok';

  return {
    service: 'attendpro-worker',
    status,
    environment: appEnv,
    timestamp: new Date().toISOString(),
    dependencies: checks,
  };
}

export async function checkWorkerDatabase(db: DbClientHandle): Promise<DependencyHealth> {
  const start = performance.now();
  try {
    await db.prisma.$queryRaw`SELECT 1`;
    return {
      status: 'up',
      latencyMs: Math.round(performance.now() - start),
      detail: 'PostgreSQL reachable from worker',
    };
  } catch (error) {
    return {
      status: 'down',
      latencyMs: null,
      detail: `PostgreSQL unavailable: ${error instanceof Error ? error.message : 'unknown error'}`,
    };
  }
}

export async function checkWorkerRedis(redisUrl: string): Promise<DependencyHealth> {
  const start = performance.now();
  const client = new Redis(redisUrl, {
    lazyConnect: true,
    connectTimeout: 800,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    retryStrategy: () => null,
  });
  client.on('error', () => undefined);

  try {
    await client.connect();
    const pong = await client.ping();
    return {
      status: pong === 'PONG' ? 'up' : 'down',
      latencyMs: Math.round(performance.now() - start),
      detail: pong === 'PONG' ? 'Redis/Memurai reachable from worker' : `Unexpected ping: ${pong}`,
    };
  } catch (error) {
    return {
      status: 'down',
      latencyMs: null,
      detail: `Redis/Memurai unavailable at ${redisUrl}: ${
        error instanceof Error ? error.message : 'connection failed'
      }`,
    };
  } finally {
    client.disconnect();
  }
}


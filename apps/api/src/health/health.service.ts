import net from 'node:net';
import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { createDbClient, type DbClientHandle } from '@attendpro/db';
import { evaluateOverallHealth } from '@attendpro/domain';
import type { DependencyHealth, HealthResponse } from '@attendpro/shared';
import { Redis } from 'ioredis';
import { STORAGE_PORT, type StoragePort } from '../storage/storage.port.js';

@Injectable()
export class HealthService implements OnModuleDestroy {
  private readonly db: DbClientHandle;

  constructor(@Inject(STORAGE_PORT) private readonly storage: StoragePort) {
    this.db = createDbClient();
  }

  async onModuleDestroy(): Promise<void> {
    await this.db.disconnect();
  }

  async getHealth(): Promise<HealthResponse> {
    const appEnv = process.env.APP_ENV || process.env.NODE_ENV || 'development';
    const [database, storage, redis, mailpit, demoSeedLoaded] = await Promise.all([
      this.checkDatabase(),
      this.storage.checkHealth(),
      this.checkRedis(),
      this.checkMailpit(),
      this.checkDemoSeedLoaded(),
    ]);

    const status = evaluateOverallHealth({ database, storage, redis, mailpit });

    return {
      service: 'attendpro-api',
      status,
      environment: appEnv,
      demoSeedLoaded,
      timestamp: new Date().toISOString(),
      dependencies: {
        database,
        redis,
        mailpit,
        storage,
      },
    };
  }

  private async checkDatabase(): Promise<DependencyHealth> {
    const start = performance.now();
    try {
      await this.db.prisma.$queryRaw`SELECT 1`;
      return {
        status: 'up',
        latencyMs: Math.round(performance.now() - start),
        detail: 'PostgreSQL query succeeded',
      };
    } catch (error) {
      return {
        status: 'down',
        latencyMs: null,
        detail: `PostgreSQL check failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      };
    }
  }

  private async checkDemoSeedLoaded(): Promise<boolean> {
    try {
      const row = await this.db.prisma.systemMetadata.findUnique({
        where: { key: 'demo_seed_status' },
      });
      if (!row || typeof row.valueJson !== 'object' || row.valueJson === null) {
        return false;
      }
      const record = row.valueJson as Record<string, unknown>;
      return record.loaded === true;
    } catch {
      return false;
    }
  }

  private async checkRedis(): Promise<DependencyHealth> {
    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    const start = performance.now();
    const client = new Redis(redisUrl, {
      lazyConnect: true,
      connectTimeout: 800,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });
    // Prevent unhandled error events when Redis/Memurai is not installed yet
    client.on('error', () => undefined);

    try {
      await client.connect();
      const pong = await client.ping();
      return {
        status: pong === 'PONG' ? 'up' : 'down',
        latencyMs: Math.round(performance.now() - start),
        detail: pong === 'PONG' ? `Redis responded ${pong}` : `Unexpected Redis response: ${pong}`,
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

  private async checkMailpit(): Promise<DependencyHealth> {
    const host = process.env.SMTP_HOST || 'localhost';
    const port = Number(process.env.SMTP_PORT || '1025');
    const start = performance.now();

    return new Promise((resolve) => {
      const socket = new net.Socket();
      let settled = false;

      const finish = (result: DependencyHealth) => {
        if (!settled) {
          settled = true;
          socket.destroy();
          resolve(result);
        }
      };

      socket.setTimeout(800);
      socket.once('connect', () => {
        finish({
          status: 'up',
          latencyMs: Math.round(performance.now() - start),
          detail: `Mailpit SMTP reachable at ${host}:${port}`,
        });
      });
      socket.once('timeout', () => {
        finish({
          status: 'down',
          latencyMs: null,
          detail: `Mailpit SMTP timed out at ${host}:${port}`,
        });
      });
      socket.once('error', (err: NodeJS.ErrnoException) => {
        const reason = err.message || err.code || 'connection refused';
        finish({
          status: 'down',
          latencyMs: null,
          detail: `Mailpit SMTP unavailable at ${host}:${port}: ${reason}`,
        });
      });

      socket.connect(port, host);
    });
  }
}


import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const M3_IMPORT_QUEUE_NAME = 'attendpro-m3-imports';

export type M3ImportQueueJobPayload =
  | { kind: 'SCAN'; jobId: string; correlationId: string }
  | { kind: 'COMMIT'; jobId: string; correlationId: string; batchSize?: number }
  | { kind: 'JANITOR'; correlationId: string };

@Injectable()
export class ImportsQueueService implements OnModuleDestroy {
  private queue: Queue<M3ImportQueueJobPayload> | null = null;
  private connection: Redis | null = null;

  private getQueue(): Queue<M3ImportQueueJobPayload> {
    if (!this.queue) {
      const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
      this.connection = new Redis(redisUrl, {
        maxRetriesPerRequest: null,
        lazyConnect: true,
      });
      this.connection.on('error', () => undefined);
      this.queue = new Queue<M3ImportQueueJobPayload>(M3_IMPORT_QUEUE_NAME, {
        connection: this.connection,
      });
    }
    return this.queue;
  }

  async enqueueScan(jobId: string, correlationId: string, delaySeconds = 0): Promise<void> {
    try {
      await this.getQueue().add(
        'm3-scan',
        { kind: 'SCAN', jobId, correlationId },
        {
          jobId: `scan-${jobId}-${Date.now()}`,
          delay: delaySeconds > 0 ? delaySeconds * 1000 : undefined,
          removeOnComplete: 100,
          removeOnFail: 200,
        },
      );
    } catch {
      // Queue connectivity errors never crash upload/rescan commit; worker & retry recover cleanly
    }
  }

  async enqueueCommit(jobId: string, correlationId: string, batchSize?: number): Promise<void> {
    try {
      await this.getQueue().add(
        'm3-commit',
        { kind: 'COMMIT', jobId, correlationId, batchSize },
        {
          jobId: `commit-${jobId}-${Date.now()}`,
          removeOnComplete: 100,
          removeOnFail: 200,
        },
      );
    } catch {
      // Commit remains recoverable via POST /retry-commit & janitor bounds
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.queue) {
      await this.queue.close().catch(() => undefined);
      this.queue = null;
    }
    if (this.connection) {
      await this.connection.quit().catch(() => undefined);
      this.connection = null;
    }
  }
}

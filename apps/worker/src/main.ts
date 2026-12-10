import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import { createDbClient } from '@attendpro/db';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  buildWorkerHealthResponse,
  checkWorkerDatabase,
  checkWorkerRedis,
} from './health.js';
import { startM3ImportWorkers } from './imports/m3-worker.js';

function loadWorkspaceEnv(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '..', '..', '.env'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      break;
    }
  }
}

async function bootstrap(): Promise<void> {
  loadWorkspaceEnv();

  const appEnv = process.env.APP_ENV || process.env.NODE_ENV || 'development';
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
  const port = Number(process.env.PORT_WORKER || '3002');
  const db = createDbClient();

  let bullWorker: Worker | null = null;
  let m3WorkerCleanup: (() => Promise<void>) | null = null;
  const redisProbe = await checkWorkerRedis(redisUrl);
  if (redisProbe.status === 'up') {
    const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    connection.on('error', (err: Error) => {
      console.error('[worker] Redis error:', err.message);
    });
    bullWorker = new Worker(
      'attendpro-m0-health',
      async (job) => {
        return { ok: true, jobId: job.id };
      },
      { connection },
    );
    const m3Handle = await startM3ImportWorkers(db.prisma, redisUrl);
    m3WorkerCleanup = m3Handle.close;
    console.log('[worker] BullMQ workers (health + M3 imports) connected to Redis/Memurai.');
  } else {
    console.warn(`[worker] Starting in degraded mode: ${redisProbe.detail}`);
  }

  const server = http.createServer(async (req, res) => {
    if (req.url === '/health' && req.method === 'GET') {
      const [database, redis] = await Promise.all([
        checkWorkerDatabase(db),
        checkWorkerRedis(redisUrl),
      ]);
      const payload = buildWorkerHealthResponse({ database, redis }, appEnv);
      res.writeHead(payload.status === 'down' ? 503 : 200, {
        'Content-Type': 'application/json',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify(payload));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(port, () => {
    console.log(`[worker] Health endpoint listening on http://localhost:${port}/health`);
  });

  const shutdown = async () => {
    if (m3WorkerCleanup) {
      await m3WorkerCleanup();
    }
    if (bullWorker) {
      await bullWorker.close();
    }
    await db.disconnect();
    server.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void bootstrap();


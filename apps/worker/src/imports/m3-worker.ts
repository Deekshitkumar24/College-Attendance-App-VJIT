import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Role, withRlsContext, type PrismaClient } from '@attendpro/db';
import { IMPORT_LIMITS, type ImportJobStatus } from '@attendpro/shared';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';

const execFileAsync = promisify(execFile);

export const M3_IMPORT_QUEUE_NAME = 'attendpro-m3-imports';

type WorkerJobPayload =
  | { kind: 'SCAN'; jobId: string; correlationId: string }
  | { kind: 'COMMIT'; jobId: string; correlationId: string; batchSize?: number }
  | { kind: 'JANITOR'; correlationId: string };

const SYSTEM_CTX = {
  userId: '00000000-0000-0000-0000-000000000000',
  activeRole: Role.MAIN_ADMIN,
};

async function withWorkerRls<T>(
  prisma: PrismaClient,
  fn: (tx: Parameters<Parameters<typeof withRlsContext>[2]>[0]) => Promise<T>,
): Promise<T> {
  return withRlsContext(prisma, SYSTEM_CTX, async (tx) => {
    await tx.$executeRaw`SELECT pg_catalog.set_config('app.worker_context', 'm3-worker', true)`;
    return fn(tx);
  });
}

function resolveLocalStorageDir(): string {
  const configured = process.env.LOCAL_STORAGE_PATH || '.local-storage';
  if (path.isAbsolute(configured)) {
    return path.resolve(configured);
  }
  let current = process.cwd();
  for (let i = 0; i < 4; i += 1) {
    if (fsSync.existsSync(path.join(current, 'pnpm-workspace.yaml'))) {
      return path.resolve(current, configured);
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.resolve(process.cwd(), configured);
}

function safeStoragePath(baseDir: string, objectKey: string): string {
  const clean = objectKey.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || path.isAbsolute(objectKey)) {
    throw new Error(`STORAGE_INVALID_KEY:${objectKey}`);
  }
  const resolved = path.resolve(baseDir, clean);
  const rel = path.relative(baseDir, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`STORAGE_PATH_TRAVERSAL_BLOCKED:${objectKey}`);
  }
  return resolved;
}

async function deleteStorageObjectIdempotent(
  baseDir: string,
  objectKey: string,
): Promise<'DELETED' | 'ABSENT_ALREADY'> {
  try {
    await fs.unlink(safeStoragePath(baseDir, objectKey));
    return 'DELETED';
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
      return 'ABSENT_ALREADY';
    }
    throw err;
  }
}

async function scanFileFailClosed(
  buffer: Buffer,
  filename: string,
): Promise<{ outcome: 'SCAN_PASSED' | 'REJECTED_MALWARE' | 'SCAN_UNAVAILABLE'; errorCode?: string }> {
  const driver = (process.env.MALWARE_SCANNER_DRIVER || '').trim().toLowerCase();
  if (driver !== 'mpcmdrun') {
    return { outcome: 'SCAN_UNAVAILABLE', errorCode: 'SCANNER_NOT_CONFIGURED_Q07' };
  }
  const binPath =
    process.env.MALWARE_SCANNER_BIN?.trim() ||
    'C:\\Program Files\\Windows Defender\\MpCmdRun.exe';
  if (!fsSync.existsSync(binPath)) {
    return { outcome: 'SCAN_UNAVAILABLE', errorCode: 'SCANNER_BINARY_MISSING' };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'attendpro-wscan-'));
  const tmpFile = path.join(tmpDir, path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_') || 'upload.bin');
  try {
    await fs.writeFile(tmpFile, buffer);
    await execFileAsync(binPath, ['-Scan', '-ScanType', '3', '-File', tmpFile, '-DisableRemediation'], {
      timeout: 30_000,
      windowsHide: true,
    });
    return { outcome: 'SCAN_PASSED' };
  } catch (err) {
    const code = (err as { code?: number | string }).code;
    if (code === 2) {
      return { outcome: 'REJECTED_MALWARE', errorCode: 'MALWARE_DETECTED' };
    }
    return { outcome: 'SCAN_UNAVAILABLE', errorCode: 'SCANNER_EXECUTION_FAILED' };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function startM3ImportWorkers(
  prisma: PrismaClient,
  redisUrl: string,
): Promise<{ worker: Worker<WorkerJobPayload>; queue: Queue<WorkerJobPayload>; close: () => Promise<void> }> {
  const storageDir = resolveLocalStorageDir();
  const workerConn = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const queueConn = new Redis(redisUrl, { maxRetriesPerRequest: null });
  workerConn.on('error', () => undefined);
  queueConn.on('error', () => undefined);

  const queue = new Queue<WorkerJobPayload>(M3_IMPORT_QUEUE_NAME, { connection: queueConn });

  // Register hourly retention janitor job scheduler in BullMQ v6
  await queue
    .upsertJobScheduler(
      'm3-janitor-hourly',
      { pattern: '0 * * * *' },
      {
        name: 'm3-janitor-hourly',
        data: { kind: 'JANITOR', correlationId: 'm3-janitor-cron' },
        opts: {
          removeOnComplete: 24,
          removeOnFail: 50,
        },
      },
    )
    .catch(() => undefined);

  const worker = new Worker<WorkerJobPayload>(
    M3_IMPORT_QUEUE_NAME,
    async (job) => {
      const payload = job.data;
      if (payload.kind === 'SCAN') {
        const jobRow = await withWorkerRls(prisma, async (tx) => {
          const rows = await tx.$queryRaw<
            Array<{ status: ImportJobStatus; source_filename: string; source_sha256: string; source_storage_key: string | null }>
          >`SELECT status, source_filename, source_sha256, source_storage_key FROM public.import_jobs WHERE id = ${payload.jobId}::uuid`;
          if (!rows[0]) return null;
          if (rows[0].status === 'UPLOADED' || rows[0].status === 'SCAN_UNAVAILABLE_RETRYABLE') {
            await tx.$queryRaw`
              SELECT * FROM public.app_import_record_scan_outcome(
                ${payload.jobId}::uuid, 'BEGIN_AUTO_SCAN'::text, NULL::text, NULL::text, ${payload.correlationId}::text
              )
            `;
          }
          return rows[0];
        });
        if (!jobRow?.source_storage_key) return { skipped: true };

        let outcome: 'SCAN_PASSED' | 'REJECTED_MALWARE' | 'REJECTED_UNSUPPORTED' | 'SCAN_UNAVAILABLE' = 'SCAN_UNAVAILABLE';
        let errCode = 'SCANNER_ERROR';
        try {
          const buf = await fs.readFile(safeStoragePath(storageDir, jobRow.source_storage_key));
          const sha = crypto.createHash('sha256').update(buf).digest('hex');
          if (sha !== jobRow.source_sha256) {
            outcome = 'REJECTED_UNSUPPORTED';
            errCode = 'SOURCE_HASH_MISMATCH';
          } else {
            const sr = await scanFileFailClosed(buf, jobRow.source_filename);
            outcome = sr.outcome;
            errCode = sr.errorCode || 'SCANNER_UNAVAILABLE';
          }
        } catch {
          outcome = 'SCAN_UNAVAILABLE';
          errCode = 'SCAN_IO_ERROR';
        }

        const out = await withWorkerRls(prisma, async (tx) => {
          return tx.$queryRaw<Array<{ new_status: ImportJobStatus; auto_retry_delay_sec: number | null; purge_source_now: boolean }>>`
            SELECT new_status, auto_retry_delay_sec, purge_source_now FROM public.app_import_record_scan_outcome(
              ${payload.jobId}::uuid, 'FINISH_SCAN'::text, ${outcome}::text, ${errCode}::text, ${payload.correlationId}::text
            )
          `;
        });
        const res = out[0];
        if (res?.purge_source_now && jobRow.source_storage_key) {
          await deleteStorageObjectIdempotent(storageDir, jobRow.source_storage_key).catch(() => undefined);
        }
        if (res?.new_status === 'SCAN_UNAVAILABLE_RETRYABLE' && res.auto_retry_delay_sec) {
          await queue.add(
            'm3-scan-retry',
            { kind: 'SCAN', jobId: payload.jobId, correlationId: payload.correlationId },
            { delay: res.auto_retry_delay_sec * 1000, jobId: `scan-${payload.jobId}-${Date.now()}` },
          );
        }
        return { newStatus: res?.new_status };
      }

      if (payload.kind === 'COMMIT') {
        const batchSize = payload.batchSize ?? IMPORT_LIMITS.DEFAULT_COMMIT_BATCH_SIZE;
        await withWorkerRls(prisma, (tx) =>
          tx.$queryRaw`
            SELECT * FROM public.app_import_commit_batch(
              ${payload.jobId}::uuid, 'BEGIN_BATCH'::text, ARRAY[]::uuid[], ${payload.correlationId}::text
            )
          `,
        );

        const rowIds = await withWorkerRls(prisma, async (tx) => {
          const r = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM public.import_rows
            WHERE job_id = ${payload.jobId}::uuid
              AND commit_outcome = 'PENDING'::public."ImportRowCommitOutcome"
              AND action_kind IN ('CREATE', 'UPDATE')
            ORDER BY row_number ASC
          `;
          return r.map((x) => x.id);
        });

        try {
          for (let i = 0; i < rowIds.length; i += batchSize) {
            const chunk = rowIds.slice(i, i + batchSize);
            await withWorkerRls(prisma, (tx) =>
              tx.$queryRaw`
                SELECT * FROM public.app_import_commit_batch(
                  ${payload.jobId}::uuid, 'APPLY_BATCH'::text, ${chunk}::uuid[], ${payload.correlationId}::text
                )
              `,
            );
          }
          await withWorkerRls(prisma, (tx) =>
            tx.$queryRaw`
              SELECT * FROM public.app_import_commit_batch(
                ${payload.jobId}::uuid, 'FINALIZE_COMMIT'::text, ARRAY[]::uuid[], ${payload.correlationId}::text
              )
            `,
          );
          await deleteStorageObjectIdempotent(storageDir, `imports/${payload.jobId}/converted.xlsx`).catch(() => undefined);
          return { committed: true };
        } catch {
          await withWorkerRls(prisma, (tx) =>
            tx.$queryRaw`
              SELECT * FROM public.app_import_commit_batch(
                ${payload.jobId}::uuid, 'FAIL_TRANSIENT'::text, ARRAY[]::uuid[], ${payload.correlationId}::text
              )
            `,
          );
          return { committed: false };
        }
      }

      if (payload.kind === 'JANITOR') {
        const nowIso = new Date().toISOString();
        const candidates = await withWorkerRls(prisma, (tx) =>
          tx.$queryRaw<
            Array<{
              id: string;
              status: ImportJobStatus;
              source_storage_key: string | null;
              converted_xlsx_storage_key: string | null;
              error_workbook_storage_key: string | null;
              commit_key_reserved: boolean;
              scan_recovery_deadline_at: Date | null;
              staging_expires_at: Date | null;
              commit_recovery_deadline_at: Date | null;
              commit_key_expires_at: Date | null;
              source_blob_expires_at: Date | null;
              error_workbook_expires_at: Date | null;
            }>
          >`
            SELECT id, status, source_storage_key, converted_xlsx_storage_key, error_workbook_storage_key,
                   commit_key_reserved, scan_recovery_deadline_at, staging_expires_at,
                   commit_recovery_deadline_at, commit_key_expires_at,
                   source_blob_expires_at, error_workbook_expires_at
            FROM public.import_jobs
            WHERE status NOT IN ('SCANNING', 'QUEUED', 'COMMITTING')
              AND (
                (status = 'SCAN_RETRY_EXHAUSTED' AND scan_recovery_deadline_at <= ${nowIso}::timestamptz)
                OR (status IN ('UPLOADED', 'SCAN_UNAVAILABLE_RETRYABLE', 'VALIDATING', 'VALIDATED') AND staging_expires_at <= ${nowIso}::timestamptz)
                OR (status IN ('FAILED_COMMIT_RETRYABLE', 'PARTIAL_FAILED') AND commit_recovery_deadline_at <= ${nowIso}::timestamptz)
                OR (status = 'COMPLETED' AND commit_key_reserved = true AND commit_key_expires_at <= ${nowIso}::timestamptz)
                OR (source_storage_key IS NOT NULL AND source_blob_expires_at <= ${nowIso}::timestamptz)
                OR (error_workbook_storage_key IS NOT NULL AND error_workbook_expires_at <= ${nowIso}::timestamptz)
              )
          `,
        );

        const nowMs = Date.now();
        for (const c of candidates) {
          try {
            await withWorkerRls(prisma, async (tx) => {
              await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(${c.id}::text))`;
              const fresh = (
                await tx.$queryRaw<typeof candidates>`
                  SELECT id, status, source_storage_key, converted_xlsx_storage_key, error_workbook_storage_key,
                         commit_key_reserved, scan_recovery_deadline_at, staging_expires_at,
                         commit_recovery_deadline_at, commit_key_expires_at,
                         source_blob_expires_at, error_workbook_expires_at
                  FROM public.import_jobs WHERE id = ${c.id}::uuid
                `
              )[0];
              if (!fresh || ['SCANNING', 'QUEUED', 'COMMITTING'].includes(fresh.status)) return;

              if (
                (fresh.status === 'SCAN_RETRY_EXHAUSTED' &&
                  fresh.scan_recovery_deadline_at &&
                  nowMs >= fresh.scan_recovery_deadline_at.getTime()) ||
                (['UPLOADED', 'SCAN_UNAVAILABLE_RETRYABLE', 'VALIDATING', 'VALIDATED'].includes(fresh.status) &&
                  fresh.staging_expires_at &&
                  nowMs >= fresh.staging_expires_at.getTime()) ||
                (fresh.status === 'FAILED_COMMIT_RETRYABLE' &&
                  fresh.commit_recovery_deadline_at &&
                  nowMs >= fresh.commit_recovery_deadline_at.getTime())
              ) {
                const info: Record<string, unknown> = { reason: 'TTL_EXPIRED' };
                for (const key of [fresh.source_storage_key, fresh.converted_xlsx_storage_key, fresh.error_workbook_storage_key]) {
                  if (key && (await deleteStorageObjectIdempotent(storageDir, key)) === 'ABSENT_ALREADY') {
                    info.absenceDetected = true;
                  }
                }
                await tx.$queryRaw`
                  SELECT * FROM public.app_import_janitor_step(
                    ${fresh.id}::uuid, 'CLEAN_EXPIRED'::text, ${JSON.stringify(info)}::jsonb, ${payload.correlationId}::text
                  )
                `;
                return;
              }

              if (
                fresh.status === 'PARTIAL_FAILED' &&
                fresh.commit_recovery_deadline_at &&
                nowMs >= fresh.commit_recovery_deadline_at.getTime()
              ) {
                if (fresh.converted_xlsx_storage_key) {
                  await deleteStorageObjectIdempotent(storageDir, fresh.converted_xlsx_storage_key);
                }
                await tx.$queryRaw`
                  SELECT * FROM public.app_import_janitor_step(
                    ${fresh.id}::uuid, 'FINALIZE_PARTIAL'::text, '{}'::jsonb, ${payload.correlationId}::text
                  )
                `;
                return;
              }

              if (
                fresh.status === 'COMPLETED' &&
                fresh.commit_key_reserved &&
                fresh.commit_key_expires_at &&
                nowMs >= fresh.commit_key_expires_at.getTime()
              ) {
                await tx.$queryRaw`
                  SELECT * FROM public.app_import_janitor_step(
                    ${fresh.id}::uuid, 'RELEASE_COMMIT_KEY'::text, '{}'::jsonb, ${payload.correlationId}::text
                  )
                `;
              }

              const purgeSource = Boolean(
                fresh.source_storage_key && fresh.source_blob_expires_at && nowMs >= fresh.source_blob_expires_at.getTime(),
              );
              const purgeErrorWb = Boolean(
                fresh.error_workbook_storage_key && fresh.error_workbook_expires_at && nowMs >= fresh.error_workbook_expires_at.getTime(),
              );
              if (purgeSource || purgeErrorWb) {
                let absenceDetected = false;
                if (purgeSource && fresh.source_storage_key && (await deleteStorageObjectIdempotent(storageDir, fresh.source_storage_key)) === 'ABSENT_ALREADY') {
                  absenceDetected = true;
                }
                if (purgeErrorWb && fresh.error_workbook_storage_key && (await deleteStorageObjectIdempotent(storageDir, fresh.error_workbook_storage_key)) === 'ABSENT_ALREADY') {
                  absenceDetected = true;
                }
                await tx.$queryRaw`
                  SELECT * FROM public.app_import_janitor_step(
                    ${fresh.id}::uuid, 'PURGE_ARTIFACTS'::text, ${JSON.stringify({ purgeSource, purgeErrorWb, absenceDetected })}::jsonb, ${payload.correlationId}::text
                  )
                `;
              }
            });
          } catch (err) {
            await withWorkerRls(prisma, (tx) =>
              tx.$queryRaw`
                SELECT * FROM public.app_import_janitor_step(
                  ${c.id}::uuid, 'PURGE_FAILED'::text, ${JSON.stringify({ message: err instanceof Error ? err.message : 'delete_failed' })}::jsonb, ${payload.correlationId}::text
                )
              `,
            ).catch(() => undefined);
          }
        }
        return { janitorRan: true };
      }

      return { ok: true };
    },
    { connection: workerConn },
  );

  return {
    worker,
    queue,
    close: async () => {
      await worker.close().catch(() => undefined);
      await queue.close().catch(() => undefined);
      await workerConn.quit().catch(() => undefined);
      await queueConn.quit().catch(() => undefined);
    },
  };
}

import { Inject, Injectable } from '@nestjs/common';
import {
  decodeCsvBytes,
  parseCsvMatrix,
  type RawSheetCell,
} from '@attendpro/domain';
import { IMPORT_LIMITS, type ImportJobStatus } from '@attendpro/shared';
import { Role } from '@attendpro/db';
import { logSafe } from '../common/safe-logger.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { STORAGE_PORT, type StoragePort } from '../storage/storage.port.js';
import { ImportsQueueService } from './imports.queue.js';
import { MALWARE_SCANNER_PORT, type MalwareScannerPort } from './malware-scanner.port.js';
import { WorkbookSecurityError, inspectAndParseXlsxBuffer, verifySha256OrThrow } from './workbook.security.js';
import { XLS_CONVERTER_PORT, type XlsConverterPort } from './xls-converter.port.js';

export interface LoadedWorkbookMatrix {
  sheets: Array<{ name: string; state: 'visible' | 'hidden' | 'veryHidden'; selectedByDefault: boolean; rowCount: number }>;
  matrixBySheet: Record<string, RawSheetCell[][]>;
  convertedXlsxStorageKey: string | null;
  convertedXlsxSha256: string | null;
}

@Injectable()
export class ImportsProcessorService {
  constructor(
    private readonly db: PrismaService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @Inject(MALWARE_SCANNER_PORT) private readonly scanner: MalwareScannerPort,
    @Inject(XLS_CONVERTER_PORT) private readonly xlsConverter: XlsConverterPort,
    private readonly queue: ImportsQueueService,
  ) {}

  async runScanForJob(
    jobId: string,
    correlationId: string,
    ctx?: { userId: string; activeRole: Role },
    options?: { skipAutoRetrySchedule?: boolean },
  ): Promise<{ newStatus: ImportJobStatus; delaySeconds: number | null }> {
    const rlsCtx = ctx ?? { userId: '00000000-0000-0000-0000-000000000000', activeRole: Role.MAIN_ADMIN };
    const isSystemWorker = rlsCtx.userId === '00000000-0000-0000-0000-000000000000';
    const startRow = await this.db.withRls(rlsCtx, async (tx) => {
      if (isSystemWorker) {
        await tx.$executeRaw`SELECT pg_catalog.set_config('app.worker_context', 'm3-worker', true)`;
      }
      const jobRows = await tx.$queryRaw<
        Array<{
          id: string;
          status: ImportJobStatus;
          source_filename: string;
          source_sha256: string;
          source_storage_key: string | null;
        }>
      >`
        SELECT id, status, source_filename, source_sha256, source_storage_key
        FROM public.import_jobs
        WHERE id = ${jobId}::uuid
      `;
      const job = jobRows[0];
      if (!job) {
        return null;
      }

      if (job.status === 'UPLOADED' || job.status === 'SCAN_UNAVAILABLE_RETRYABLE') {
        await tx.$queryRaw`
          SELECT * FROM public.app_import_record_scan_outcome(
            ${jobId}::uuid, 'BEGIN_AUTO_SCAN'::text, NULL::text, NULL::text, ${correlationId}::text
          )
        `;
      }
      return job;
    });

    if (!startRow || !startRow.source_storage_key) {
      return { newStatus: startRow?.status ?? 'CLEANED_UP', delaySeconds: null };
    }

    let outcomeCode: 'SCAN_PASSED' | 'REJECTED_MALWARE' | 'REJECTED_UNSUPPORTED' | 'SCAN_UNAVAILABLE' =
      'SCAN_UNAVAILABLE';
    let detailCode = 'SCANNER_ERROR';

    try {
      const buf = await this.storage.getObject(startRow.source_storage_key);
      verifySha256OrThrow(buf, startRow.source_sha256, 'SOURCE_HASH_MISMATCH');

      const scanRes = await this.scanner.scanBuffer(buf, startRow.source_filename);
      if (scanRes.status === 'SCAN_PASSED') {
        outcomeCode = 'SCAN_PASSED';
      } else if (scanRes.status === 'SCAN_FAILED') {
        outcomeCode = 'REJECTED_MALWARE';
        detailCode = scanRes.errorCode || 'MALWARE_DETECTED';
      } else {
        outcomeCode = 'SCAN_UNAVAILABLE';
        detailCode = scanRes.errorCode || 'SCANNER_UNAVAILABLE';
      }
    } catch (err) {
      if (err instanceof WorkbookSecurityError) {
        outcomeCode = 'REJECTED_UNSUPPORTED';
        detailCode = err.code;
      } else {
        outcomeCode = 'SCAN_UNAVAILABLE';
        detailCode = 'SCAN_IO_ERROR';
      }
    }

    const resRows = await this.db.withRls(rlsCtx, async (tx) => {
      if (isSystemWorker) {
        await tx.$executeRaw`SELECT pg_catalog.set_config('app.worker_context', 'm3-worker', true)`;
      }
      return tx.$queryRaw<
        Array<{
          job_id: string;
          new_status: ImportJobStatus;
          auto_retry_delay_sec: number | null;
          purge_source_now: boolean;
        }>
      >`
        SELECT * FROM public.app_import_record_scan_outcome(
          ${jobId}::uuid, 'FINISH_SCAN'::text, ${outcomeCode}::text, ${detailCode}::text, ${correlationId}::text
        )
      `;
    });

    const res = resRows[0]!;
    if (res.purge_source_now && startRow.source_storage_key) {
      await this.storage.deleteObject(startRow.source_storage_key).catch(() => undefined);
    }

    if (
      res.new_status === 'SCAN_UNAVAILABLE_RETRYABLE' &&
      res.auto_retry_delay_sec &&
      !options?.skipAutoRetrySchedule
    ) {
      await this.queue.enqueueScan(jobId, correlationId, res.auto_retry_delay_sec);
    }

    return {
      newStatus: res.new_status,
      delaySeconds: res.auto_retry_delay_sec,
    };
  }

  /**
   * Loads and security-inspects the workbook (CSV or XLSX or XLS via headless LibreOffice + converted XLSX checks).
   */
  async loadVerifiedWorkbookForJob(
    job: {
      id: string;
      source_filename: string;
      source_mime: string;
      source_sha256: string;
      source_storage_key: string;
      converted_xlsx_storage_key: string | null;
      converted_xlsx_sha256: string | null;
    },
    ctx: { userId: string; activeRole: Role },
    correlationId: string,
  ): Promise<LoadedWorkbookMatrix> {
    const ext = job.source_filename.toLowerCase().split('.').pop() || '';
    const rawBuf = await this.storage.getObject(job.source_storage_key);
    verifySha256OrThrow(rawBuf, job.source_sha256, 'SOURCE_HASH_MISMATCH');

    if (rawBuf.length > IMPORT_LIMITS.MAX_FILE_BYTES) {
      throw new WorkbookSecurityError('FILE_SIZE_LIMIT_EXCEEDED', 'File exceeds 10 MB limit.');
    }

    if (ext === 'csv' || job.source_mime.includes('csv')) {
      const decoded = decodeCsvBytes(rawBuf);
      const parsed = parseCsvMatrix(decoded.text);
      const matrix: RawSheetCell[][] = parsed.rows.map((r) => r.map((rawValue) => ({ rawValue })));
      return {
        sheets: [{ name: 'CSV', state: 'visible', selectedByDefault: true, rowCount: matrix.length }],
        matrixBySheet: { CSV: matrix },
        convertedXlsxStorageKey: null,
        convertedXlsxSha256: null,
      };
    }

    if (ext === 'xls') {
      let xlsxBuf: Buffer;
      let xlsxSha: string;
      let convKey = job.converted_xlsx_storage_key;

      if (convKey && job.converted_xlsx_sha256) {
        xlsxBuf = await this.storage.getObject(convKey);
        xlsxSha = verifySha256OrThrow(
          xlsxBuf,
          job.converted_xlsx_sha256,
          'CONVERTED_ARTIFACT_TAMPERED',
        );
      } else {
        const converted = await this.xlsConverter.convertXlsToXlsx(rawBuf, job.source_filename);
        xlsxBuf = converted.xlsxBuffer;
        xlsxSha = converted.sha256;

        // Rescan converted artifact if scanner is configured
        const convScan = await this.scanner.scanBuffer(xlsxBuf, `${job.source_filename}.xlsx`);
        if (convScan.status === 'SCAN_FAILED') {
          throw new WorkbookSecurityError(
            'CONVERTED_ARTIFACT_MALWARE',
            'Converted XLSX failed malware verification.',
          );
        }
        if (convScan.status === 'SCAN_UNAVAILABLE') {
          throw new WorkbookSecurityError(
            convScan.errorCode || 'CONVERTED_SCAN_UNAVAILABLE',
            convScan.detail,
          );
        }

        convKey = `imports/${job.id}/converted.xlsx`;
        await this.storage.putObject(convKey, xlsxBuf);

        await this.db.withRls(ctx, async (tx) => {
          await tx.$queryRaw`
            SELECT * FROM public.app_import_finalize_validation(
              ${job.id}::uuid, 'RECORD_XLS_CONVERSION'::text, ${convKey}::text, ${xlsxSha}::text,
              NULL::text, NULL::jsonb, true, NULL::text, ${correlationId}::text
            )
          `;
        });
      }

      let inspected;
      try {
        inspected = await inspectAndParseXlsxBuffer(xlsxBuf, {
          expectedSha256: xlsxSha,
          hashMismatchCode: 'CONVERTED_ARTIFACT_TAMPERED',
        });
      } catch (err) {
        if (err instanceof WorkbookSecurityError && !err.code.startsWith('CONVERTED_')) {
          throw new WorkbookSecurityError(`CONVERTED_${err.code}`, err.message);
        }
        throw err;
      }
      return {
        sheets: inspected.sheets,
        matrixBySheet: inspected.matrixBySheet,
        convertedXlsxStorageKey: convKey,
        convertedXlsxSha256: xlsxSha,
      };
    }

    if (ext === 'xlsm') {
      throw new WorkbookSecurityError(
        'MACRO_ENABLED_WORKBOOK_REJECTED',
        'Macro-enabled .xlsm files are strictly prohibited.',
      );
    }

    const inspected = await inspectAndParseXlsxBuffer(rawBuf, {
      expectedSha256: job.source_sha256,
      hashMismatchCode: 'SOURCE_HASH_MISMATCH',
    });
    return {
      sheets: inspected.sheets,
      matrixBySheet: inspected.matrixBySheet,
      convertedXlsxStorageKey: null,
      convertedXlsxSha256: null,
    };
  }

  async executeCommitInBatches(
    jobId: string,
    correlationId: string,
    ctx: { userId: string; activeRole: Role },
    batchSize: number = IMPORT_LIMITS.DEFAULT_COMMIT_BATCH_SIZE,
  ): Promise<{ finalStatus: ImportJobStatus; processedRows: number }> {
    await this.db.withRls(ctx, async (tx) => {
      await tx.$queryRaw`
        SELECT * FROM public.app_import_commit_batch(
          ${jobId}::uuid, 'BEGIN_BATCH'::text, ARRAY[]::uuid[], ${correlationId}::text
        )
      `;
    });

    const pendingRowIds = await this.db.withRls(ctx, async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.import_rows
        WHERE job_id = ${jobId}::uuid
          AND commit_outcome = 'PENDING'::public."ImportRowCommitOutcome"
          AND action_kind IN ('CREATE', 'UPDATE')
        ORDER BY row_number ASC
      `;
      return rows.map((r) => r.id);
    });

    let totalProcessed = 0;
    try {
      for (let i = 0; i < pendingRowIds.length; i += batchSize) {
        const chunk = pendingRowIds.slice(i, i + batchSize);
        const batchOut = await this.db.withRls(ctx, async (tx) => {
          return tx.$queryRaw<Array<{ processed: number }>>`
            SELECT processed FROM public.app_import_commit_batch(
              ${jobId}::uuid, 'APPLY_BATCH'::text, ${chunk}::uuid[], ${correlationId}::text
            )
          `;
        });
        totalProcessed += batchOut[0]?.processed ?? 0;
      }

      // Mark NOOP rows cleanly if any stayed PENDING
      const finalOut = await this.db.withRls(ctx, async (tx) => {
        return tx.$queryRaw<Array<{ new_status: ImportJobStatus }>>`
          SELECT new_status FROM public.app_import_commit_batch(
            ${jobId}::uuid, 'FINALIZE_COMMIT'::text, ARRAY[]::uuid[], ${correlationId}::text
          )
        `;
      });
      const finalStatus = finalOut[0]!.new_status;

      // Delete temporary converted.xlsx if settled cleanly
      if (finalStatus === 'COMPLETED' || finalStatus === 'PARTIAL_FAILED' || finalStatus === 'FAILED_COMMIT_RETRYABLE') {
        await this.storage.deleteObject(`imports/${jobId}/converted.xlsx`).catch(() => undefined);
      }

      return { finalStatus, processedRows: totalProcessed };
    } catch (err) {
      logSafe('error', 'import.commit_batch_transient_error', {
        jobId,
        correlationId,
        error: err instanceof Error ? err.message : 'unknown_error',
      });
      const failOut = await this.db.withRls(ctx, async (tx) => {
        return tx.$queryRaw<Array<{ new_status: ImportJobStatus }>>`
          SELECT new_status FROM public.app_import_commit_batch(
            ${jobId}::uuid, 'FAIL_TRANSIENT'::text, ARRAY[]::uuid[], ${correlationId}::text
          )
        `;
      });
      return {
        finalStatus: failOut[0]?.new_status ?? 'FAILED_COMMIT_RETRYABLE',
        processedRows: totalProcessed,
      };
    }
  }

  /**
   * Retention janitor step: acquires per-job lock (301) inside `#51 app_import_janitor_step`,
   * skips active `SCANNING`/`QUEUED`/`COMMITTING`, purges expired blobs idempotently (recording
   * `ENOENT` -> ABSENT_ALREADY and logging `import.artifact_purge_failed` on transient storage I/O failures).
   */
  async runJanitorSweep(
    correlationId: string,
    ctx: { userId: string; activeRole: Role } = {
      userId: '00000000-0000-0000-0000-000000000000',
      activeRole: Role.MAIN_ADMIN,
    },
    nowOverride?: Date,
  ): Promise<{ cleanedUp: number; partialFinalized: number; releasedKeys: number; purgedArtifacts: number }> {
    const nowIso = (nowOverride ?? new Date()).toISOString();
    const isSystemWorker = ctx.userId === '00000000-0000-0000-0000-000000000000';
    const candidates = await this.db.withRls(ctx, async (tx) => {
      if (isSystemWorker) {
        await tx.$executeRaw`SELECT pg_catalog.set_config('app.worker_context', 'm3-worker', true)`;
      }
      return tx.$queryRaw<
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
            OR (status = 'FAILED_COMMIT_RETRYABLE' AND commit_recovery_deadline_at <= ${nowIso}::timestamptz)
            OR (status = 'PARTIAL_FAILED' AND commit_recovery_deadline_at <= ${nowIso}::timestamptz)
            OR (status = 'COMPLETED' AND commit_key_reserved = true AND commit_key_expires_at <= ${nowIso}::timestamptz)
            OR (source_storage_key IS NOT NULL AND source_blob_expires_at <= ${nowIso}::timestamptz)
            OR (error_workbook_storage_key IS NOT NULL AND error_workbook_expires_at <= ${nowIso}::timestamptz)
          )
      `;
    });

    const stats = { cleanedUp: 0, partialFinalized: 0, releasedKeys: 0, purgedArtifacts: 0 };
    const nowMs = (nowOverride ?? new Date()).getTime();

    for (const c of candidates) {
      try {
        await this.db.withRls(ctx, async (tx) => {
          if (isSystemWorker) {
            await tx.$executeRaw`SELECT pg_catalog.set_config('app.worker_context', 'm3-worker', true)`;
          }
          await tx.$executeRaw`SELECT pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(${c.id}::text))`;
          const freshRows = await tx.$queryRaw<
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
            WHERE id = ${c.id}::uuid
          `;
          const fresh = freshRows[0];
          if (!fresh || ['SCANNING', 'QUEUED', 'COMMITTING'].includes(fresh.status)) {
            return;
          }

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
            const purgeInfo: Record<string, unknown> = { reason: 'TTL_EXPIRED' };
            for (const key of [
              fresh.source_storage_key,
              fresh.converted_xlsx_storage_key,
              fresh.error_workbook_storage_key,
            ]) {
              if (key) {
                const delRes = await this.storage.deleteObject(key);
                if (delRes === 'ABSENT_ALREADY') {
                  purgeInfo.absenceDetected = true;
                }
              }
            }
            await tx.$queryRaw`
              SELECT * FROM public.app_import_janitor_step(
                ${fresh.id}::uuid, 'CLEAN_EXPIRED'::text, ${JSON.stringify(purgeInfo)}::jsonb, ${correlationId}::text
              )
            `;
            stats.cleanedUp += 1;
            return;
          }

          if (
            fresh.status === 'PARTIAL_FAILED' &&
            fresh.commit_recovery_deadline_at &&
            nowMs >= fresh.commit_recovery_deadline_at.getTime()
          ) {
            if (fresh.converted_xlsx_storage_key) {
              await this.storage.deleteObject(fresh.converted_xlsx_storage_key);
            }
            await tx.$queryRaw`
              SELECT * FROM public.app_import_janitor_step(
                ${fresh.id}::uuid, 'FINALIZE_PARTIAL'::text, '{}'::jsonb, ${correlationId}::text
              )
            `;
            stats.partialFinalized += 1;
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
                ${fresh.id}::uuid, 'RELEASE_COMMIT_KEY'::text, '{}'::jsonb, ${correlationId}::text
              )
            `;
            stats.releasedKeys += 1;
          }

          const purgeSource = Boolean(
            fresh.source_storage_key &&
              fresh.source_blob_expires_at &&
              nowMs >= fresh.source_blob_expires_at.getTime(),
          );
          const purgeErrorWb = Boolean(
            fresh.error_workbook_storage_key &&
              fresh.error_workbook_expires_at &&
              nowMs >= fresh.error_workbook_expires_at.getTime(),
          );

          if (purgeSource || purgeErrorWb) {
            let absenceDetected = false;
            if (purgeSource && fresh.source_storage_key) {
              const res = await this.storage.deleteObject(fresh.source_storage_key);
              if (res === 'ABSENT_ALREADY') absenceDetected = true;
            }
            if (purgeErrorWb && fresh.error_workbook_storage_key) {
              const res = await this.storage.deleteObject(fresh.error_workbook_storage_key);
              if (res === 'ABSENT_ALREADY') absenceDetected = true;
            }
            await tx.$queryRaw`
              SELECT * FROM public.app_import_janitor_step(
                ${fresh.id}::uuid, 'PURGE_ARTIFACTS'::text,
                ${JSON.stringify({ purgeSource, purgeErrorWb, absenceDetected })}::jsonb,
                ${correlationId}::text
              )
            `;
            stats.purgedArtifacts += 1;
          }
        });
      } catch (err) {
        await this.db
          .withRls(ctx, async (tx) => {
            if (isSystemWorker) {
              await tx.$executeRaw`SELECT pg_catalog.set_config('app.worker_context', 'm3-worker', true)`;
            }
            await tx.$queryRaw`
              SELECT * FROM public.app_import_janitor_step(
                ${c.id}::uuid, 'PURGE_FAILED'::text,
                ${JSON.stringify({ message: err instanceof Error ? err.message : 'delete_failed' })}::jsonb,
                ${correlationId}::text
              )
            `;
          })
          .catch(() => undefined);
      }
    }

    return stats;
  }
}

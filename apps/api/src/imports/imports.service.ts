import crypto from 'node:crypto';
import path from 'node:path';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, Role, ScopeType } from '@attendpro/db';
import {
  AUTH_POLICY,
  autoMapHeaders,
  ciKey,
  detectHeaderRow,
  normalizeHeaderLabel,
  normalizeIdentifierPreserveLeadingZeros,
  validateStudentRosterRows,
  type ExistingStudentSnapshot,
  type SectionLookupEntry,
} from '@attendpro/domain';
import {
  IMPORT_LIMITS,
  type CommitImportInput,
  type CreateImportMappingInput,
  type ImportJobStatus,
  type ImportScanStatus,
  type RollbackImportInput,
  type TriggerImportInvitesInput,
  type UpdateImportMappingInput,
  type ValidateImportInput,
} from '@attendpro/shared';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { MailService } from '../notifications/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CryptoService } from '../security/crypto.service.js';
import { STORAGE_PORT, type StoragePort } from '../storage/storage.port.js';
import { DelegateAccessService } from '../structure/delegate-access.service.js';
import { RollbackConflictAbortSentinel, rethrowImportError } from './imports.errors.js';
import { ImportsProcessorService } from './imports.processor.js';
import { ImportsQueueService } from './imports.queue.js';
import {
  WorkbookSecurityError,
  buildErrorWorkbookBuffer,
  extractMappedRowsFromMatrix,
} from './workbook.security.js';
import { XlsConverterUnavailableError } from './xls-converter.port.js';

interface DbImportJobRow {
  id: string;
  department_id: string | null;
  section_id: string | null;
  created_by_user_id: string;
  mapping_id: string | null;
  mapping_version: number;
  source_filename: string;
  source_mime: string;
  source_sha256: string;
  source_storage_key: string | null;
  converted_xlsx_storage_key: string | null;
  converted_xlsx_sha256: string | null;
  error_workbook_storage_key: string | null;
  upload_fingerprint: string;
  commit_idempotency_key: string | null;
  commit_key_reserved: boolean;
  status: ImportJobStatus;
  scan_status: ImportScanStatus;
  auto_recovery_allowed: boolean;
  manual_recovery_allowed: boolean;
  auto_scan_attempts: number;
  manual_rescan_count: number;
  last_scan_error_code: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  sheet_name: string | null;
  header_row_index: number | null;
  batch_size: number;
  total_rows: number;
  create_count: number;
  update_count: number;
  noop_count: number;
  rejected_count: number;
  applied_create_count: number;
  applied_update_count: number;
  rolled_back_row_count: number;
  validated_at: Date | null;
  staging_expires_at: Date | null;
  scan_recovery_deadline_at: Date | null;
  commit_recovery_started_at: Date | null;
  commit_recovery_deadline_at: Date | null;
  first_committed_at: Date | null;
  rollback_deadline_at: Date | null;
  completed_at: Date | null;
  rolled_back_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

@Injectable()
export class ImportsService {
  constructor(
    private readonly db: PrismaService,
    private readonly crypto: CryptoService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly delegateAccess: DelegateAccessService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly processor: ImportsProcessorService,
    private readonly queue: ImportsQueueService,
  ) {}

  private webOrigin(): string {
    return (process.env.APP_WEB_ORIGIN || process.env.WEB_ORIGIN || 'http://localhost:3000').replace(
      /\/$/,
      '',
    );
  }

  private assertImportRole(auth: AuthContext): void {
    if (
      auth.activeRole !== Role.MAIN_ADMIN &&
      auth.activeRole !== Role.HOD &&
      auth.activeRole !== Role.INCHARGE &&
      auth.activeRole !== Role.FACULTY
    ) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Your role cannot access the Import Centre.',
      });
    }
  }

  private mapJobDto(j: DbImportJobRow) {
    return {
      id: j.id,
      departmentId: j.department_id,
      sectionId: j.section_id,
      createdByUserId: j.created_by_user_id,
      mappingId: j.mapping_id,
      mappingVersion: j.mapping_version,
      sourceFilename: j.source_filename,
      sourceMime: j.source_mime,
      status: j.status,
      scanStatus: j.scan_status,
      autoRecoveryAllowed: j.auto_recovery_allowed,
      manualRecoveryAllowed: j.manual_recovery_allowed,
      autoScanAttempts: j.auto_scan_attempts,
      manualRescanCount: j.manual_rescan_count,
      lastScanErrorCode: j.last_scan_error_code,
      lastErrorCode: j.last_error_code,
      lastErrorMessage: j.last_error_message,
      sheetName: j.sheet_name,
      headerRowIndex: j.header_row_index,
      batchSize: j.batch_size,
      totalRows: j.total_rows,
      createCount: j.create_count,
      updateCount: j.update_count,
      noopCount: j.noop_count,
      rejectedCount: j.rejected_count,
      appliedCreateCount: j.applied_create_count,
      appliedUpdateCount: j.applied_update_count,
      rolledBackRowCount: j.rolled_back_row_count,
      hasErrorWorkbook: Boolean(j.error_workbook_storage_key),
      commitKeyReserved: j.commit_key_reserved,
      validatedAt: j.validated_at,
      stagingExpiresAt: j.staging_expires_at,
      scanRecoveryDeadlineAt: j.scan_recovery_deadline_at,
      commitRecoveryStartedAt: j.commit_recovery_started_at,
      commitRecoveryDeadlineAt: j.commit_recovery_deadline_at,
      rollbackDeadlineAt: j.rollback_deadline_at,
      completedAt: j.completed_at,
      rolledBackAt: j.rolled_back_at,
      createdAt: j.created_at,
      updatedAt: j.updated_at,
    };
  }

  private async getAccessibleJobRow(auth: AuthContext, jobId: string): Promise<DbImportJobRow> {
    this.assertImportRole(auth);
    const rows = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.$queryRaw<DbImportJobRow[]>`
        SELECT * FROM public.import_jobs WHERE id = ${jobId}::uuid
      `,
    );
    const job = rows[0];
    if (!job) {
      throw new NotFoundException({
        code: 'IMPORT_JOB_NOT_FOUND',
        message: 'Import job not found or outside your scope.',
      });
    }
    return job;
  }

  async listJobs(auth: AuthContext) {
    this.assertImportRole(auth);
    const rows = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.$queryRaw<DbImportJobRow[]>`
        SELECT * FROM public.import_jobs ORDER BY created_at DESC LIMIT 100
      `,
    );
    return rows.map((r) => this.mapJobDto(r));
  }

  async getJobDetail(auth: AuthContext, jobId: string) {
    const job = await this.getAccessibleJobRow(auth, jobId);
    const rows = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.importRow.findMany({
        where: { jobId },
        orderBy: { rowNumber: 'asc' },
        take: 100,
      }),
    );
    return {
      job: this.mapJobDto(job),
      sampleRows: rows,
    };
  }

  async getJobRows(auth: AuthContext, jobId: string, offset = 0, limit = 100) {
    await this.getAccessibleJobRow(auth, jobId);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.importRow.findMany({
        where: { jobId },
        orderBy: { rowNumber: 'asc' },
        skip: Math.max(0, offset),
        take: Math.min(250, Math.max(1, limit)),
      }),
    );
  }

  async listMappings(auth: AuthContext) {
    this.assertImportRole(auth);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.importMapping.findMany({
        where: { archivedAt: null },
        orderBy: { updatedAt: 'desc' },
      }),
    );
  }

  async createMapping(auth: AuthContext, input: CreateImportMappingInput, correlationId: string) {
    this.assertImportRole(auth);
    if (auth.activeRole === Role.FACULTY) {
      await this.delegateAccess.assertCanActOnDepartment({
        auth,
        departmentId: input.departmentId ?? '',
        m1Capability: 'ORG_SECTION_WRITE',
        delegateCapability: 'manage_student_profile',
        correlationId,
      });
    }
    try {
      return await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
        const created = await tx.importMapping.create({
          data: {
            departmentId: input.departmentId ?? null,
            sectionId: input.sectionId ?? null,
            templateName: input.templateName.trim(),
            sourceSignature: input.sourceSignature ?? null,
            columnMapJson: input.columnMap as unknown as Prisma.InputJsonValue,
            createdByUserId: auth.userId,
          },
        });
        await this.audit.recordInTx(tx, {
          actorId: auth.userId,
          actorRole: auth.activeRole,
          entityType: 'import_mapping',
          entityId: created.id,
          scopeDepartmentId: created.departmentId,
          action: 'import.mapping_saved',
          newJson: { templateName: created.templateName },
          correlationId,
        });
        return created;
      });
    } catch (err) {
      rethrowImportError(err);
    }
  }

  async updateMapping(
    auth: AuthContext,
    mappingId: string,
    input: UpdateImportMappingInput,
    correlationId: string,
  ) {
    this.assertImportRole(auth);
    try {
      return await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
        const existing = await tx.importMapping.findUnique({ where: { id: mappingId } });
        if (!existing) {
          throw new NotFoundException({ code: 'MAPPING_NOT_FOUND', message: 'Mapping template not found.' });
        }
        const updated = await tx.importMapping.update({
          where: { id: mappingId },
          data: {
            ...(input.templateName !== undefined ? { templateName: input.templateName.trim() } : {}),
            ...(input.columnMap !== undefined
              ? {
                  columnMapJson: input.columnMap as unknown as Prisma.InputJsonValue,
                  mappingVersion: existing.mappingVersion + 1,
                }
              : {}),
            ...(input.archive !== undefined ? { archivedAt: input.archive ? new Date() : null } : {}),
            updatedByUserId: auth.userId,
          },
        });
        await this.audit.recordInTx(tx, {
          actorId: auth.userId,
          actorRole: auth.activeRole,
          entityType: 'import_mapping',
          entityId: updated.id,
          scopeDepartmentId: updated.departmentId,
          action: input.archive ? 'import.mapping_archived' : 'import.mapping_updated',
          newJson: { templateName: updated.templateName, version: updated.mappingVersion },
          correlationId,
        });
        return updated;
      });
    } catch (err) {
      rethrowImportError(err);
    }
  }

  async uploadFile(
    auth: AuthContext,
    file: { originalname: string; mimetype: string; buffer: Buffer; size: number },
    scope: { departmentId?: string | null; sectionId?: string | null; mappingId?: string | null },
    correlationId: string,
    options?: { deferScanToWorker?: boolean },
  ) {
    this.assertImportRole(auth);
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new UnprocessableEntityException({
        code: 'EMPTY_UPLOAD_FILE',
        message: 'Uploaded file cannot be empty.',
      });
    }
    if (file.buffer.length > IMPORT_LIMITS.MAX_FILE_BYTES) {
      throw new UnprocessableEntityException({
        code: 'FILE_SIZE_LIMIT_EXCEEDED',
        message: `File exceeds maximum allowed size (${IMPORT_LIMITS.MAX_FILE_BYTES} bytes).`,
      });
    }

    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.csv', '.xlsx', '.xls'].includes(ext)) {
      throw new UnprocessableEntityException({
        code: ext === '.xlsm' ? 'MACRO_ENABLED_WORKBOOK_REJECTED' : 'UNSUPPORTED_FILE_TYPE',
        message:
          ext === '.xlsm'
            ? 'Macro-enabled .xlsm files are prohibited. Save as .xlsx or .csv.'
            : 'Only .xlsx, .xls, and .csv roster files are supported.',
      });
    }

    // Resolve scope delegate authorization if caller is overlay delegate
    let resolvedDeptId = scope.departmentId ?? null;
    if (scope.sectionId && !resolvedDeptId) {
      const secs = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
        tx.section.findUnique({ where: { id: scope.sectionId! }, select: { departmentId: true } }),
      );
      resolvedDeptId = secs?.departmentId ?? null;
    }
    if (auth.activeRole === Role.FACULTY) {
      if (!resolvedDeptId) {
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: 'Department or section scope is required for delegate upload.',
        });
      }
      await this.delegateAccess.assertCanActOnDepartment({
        auth,
        departmentId: resolvedDeptId,
        m1Capability: 'ORG_SECTION_WRITE',
        delegateCapability: 'manage_student_profile',
        correlationId,
      });
    }

    const sourceSha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const mappingVer = 1;
    const uploadFingerprint = crypto
      .createHash('sha256')
      .update(`${resolvedDeptId ?? 'INST'}:${scope.sectionId ?? 'ALL'}:${mappingVer}:${sourceSha256}`)
      .digest('hex');

    const tempStorageKey = `imports/pending-${crypto.randomUUID()}/${path.basename(file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_') || 'roster' + ext}`;
    await this.storage.putObject(tempStorageKey, file.buffer);

    try {
      const createdRows = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
        tx.$queryRaw<Array<{ job_id: string; status: ImportJobStatus; deduplicated: boolean }>>`
          SELECT * FROM public.app_import_create_or_dedup_upload(
            ${resolvedDeptId}::uuid,
            ${scope.sectionId ?? null}::uuid,
            ${scope.mappingId ?? null}::uuid,
            ${file.originalname}::text,
            ${file.mimetype || 'application/octet-stream'}::text,
            ${sourceSha256}::text,
            ${uploadFingerprint}::text,
            ${tempStorageKey}::text,
            ${correlationId}::text
          )
        `,
      );
      const outcome = createdRows[0]!;
      if (outcome.deduplicated) {
        await this.storage.deleteObject(tempStorageKey).catch(() => undefined);
      } else if (options?.deferScanToWorker) {
        await this.queue.enqueueScan(outcome.job_id, correlationId, 0);
      } else {
        await this.processor.runScanForJob(
          outcome.job_id,
          correlationId,
          { userId: auth.userId, activeRole: auth.activeRole },
          { skipAutoRetrySchedule: true },
        );
      }

      const job = await this.getAccessibleJobRow(auth, outcome.job_id);
      return {
        deduplicated: outcome.deduplicated,
        job: this.mapJobDto(job),
      };
    } catch (err) {
      await this.storage.deleteObject(tempStorageKey).catch(() => undefined);
      rethrowImportError(err);
    }
  }

  async inspectJob(auth: AuthContext, jobId: string, correlationId: string) {
    const job = await this.getAccessibleJobRow(auth, jobId);
    if (job.scan_status !== 'SCAN_PASSED') {
      throw new UnprocessableEntityException({
        code: 'SCAN_NOT_PASSED',
        message: `Workbook cannot be inspected until malware scan passes (current scan_status=${job.scan_status}, status=${job.status}).`,
      });
    }
    if (!job.source_storage_key) {
      throw new UnprocessableEntityException({
        code: 'SOURCE_ARTIFACT_MISSING',
        message: 'Source file artifact is no longer present.',
      });
    }

    try {
      const loaded = await this.processor.loadVerifiedWorkbookForJob(
        {
          id: job.id,
          source_filename: job.source_filename,
          source_mime: job.source_mime,
          source_sha256: job.source_sha256,
          source_storage_key: job.source_storage_key,
          converted_xlsx_storage_key: job.converted_xlsx_storage_key,
          converted_xlsx_sha256: job.converted_xlsx_sha256,
        },
        { userId: auth.userId, activeRole: auth.activeRole },
        correlationId,
      );

      const defaultSheet =
        loaded.sheets.find((s) => s.selectedByDefault)?.name ?? loaded.sheets[0]?.name ?? 'CSV';
      const matrix = (loaded.matrixBySheet[defaultSheet] ?? []).map((r) => r.map((c) => c.rawValue));
      const detected = detectHeaderRow(matrix);
      const mappingPreview = autoMapHeaders(detected.headers);

      return {
        jobId: job.id,
        sheets: loaded.sheets,
        defaultSheetName: defaultSheet,
        headerRowIndex: detected.headerRowIndex,
        bannerRowsSkipped: detected.bannerRowsSkipped,
        headers: detected.headers,
        mappingSuggestions: mappingPreview.suggestions,
        requiresUserConfirmation: mappingPreview.requiresUserConfirmation,
        ambiguityReasons: mappingPreview.ambiguityReasons,
      };
    } catch (err) {
      if (err instanceof XlsConverterUnavailableError) {
        rethrowImportError(err);
      }
      if (err instanceof WorkbookSecurityError) {
        await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
          tx.$queryRaw`
            SELECT * FROM public.app_import_finalize_validation(
              ${job.id}::uuid, 'FINALIZE_VALIDATION'::text, NULL::text, NULL::text,
              NULL::text, NULL::jsonb, false, ${err.code}::text, ${correlationId}::text
            )
          `,
        );
        await this.storage.deleteObject(job.source_storage_key).catch(() => undefined);
        if (job.converted_xlsx_storage_key) {
          await this.storage.deleteObject(job.converted_xlsx_storage_key).catch(() => undefined);
        }
      }
      rethrowImportError(err);
    }
  }

  async validateJob(auth: AuthContext, jobId: string, input: ValidateImportInput, correlationId: string) {
    const job = await this.getAccessibleJobRow(auth, jobId);
    if (job.scan_status !== 'SCAN_PASSED') {
      throw new UnprocessableEntityException({
        code: 'SCAN_NOT_PASSED',
        message: 'Malware scan must pass before validation.',
      });
    }
    if (!job.source_storage_key) {
      throw new UnprocessableEntityException({
        code: 'SOURCE_ARTIFACT_MISSING',
        message: 'Source file artifact missing.',
      });
    }

    try {
      const loaded = await this.processor.loadVerifiedWorkbookForJob(
        {
          id: job.id,
          source_filename: job.source_filename,
          source_mime: job.source_mime,
          source_sha256: job.source_sha256,
          source_storage_key: job.source_storage_key,
          converted_xlsx_storage_key: job.converted_xlsx_storage_key,
          converted_xlsx_sha256: job.converted_xlsx_sha256,
        },
        { userId: auth.userId, activeRole: auth.activeRole },
        correlationId,
      );

      const sheetName =
        input.sheetName ??
        loaded.sheets.find((s) => s.selectedByDefault)?.name ??
        loaded.sheets[0]!.name;
      const cellMatrix = loaded.matrixBySheet[sheetName];
      if (!cellMatrix) {
        throw new UnprocessableEntityException({
          code: 'SHEET_NOT_FOUND',
          message: `Sheet "${sheetName}" was not found in workbook.`,
        });
      }

      const strMatrix = cellMatrix.map((r) => r.map((c) => c.rawValue));
      const detected = detectHeaderRow(strMatrix);
      const headerRowIndex = input.headerRowIndex ?? detected.headerRowIndex;
      const headers = (strMatrix[headerRowIndex] ?? []).map((h) => h.trim());

      let columnMap = input.columnMap;
      if (!columnMap && input.mappingId) {
        const saved = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
          tx.importMapping.findUnique({ where: { id: input.mappingId! } }),
        );
        if (saved && Array.isArray(saved.columnMapJson)) {
          columnMap = saved.columnMapJson as Array<{ sourceHeader: string; targetField: any }>;
        }
      }
      if (!columnMap) {
        const auto = autoMapHeaders(headers);
        if (auto.requiresUserConfirmation) {
          throw new UnprocessableEntityException({
            code: 'AMBIGUOUS_COLUMN_MAPPING',
            message: auto.ambiguityReasons.join(' '),
          });
        }
        columnMap = auto.suggestions.map((s) => ({
          sourceHeader: s.sourceHeader,
          targetField: s.targetField,
        }));
      }

      // Fetch live lookup references & existing students under RLS scope
      const lookup = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
        const dbSections = await tx.section.findMany({
          include: {
            department: true,
            programme: true,
            semester: { include: { academicYear: true } },
          },
        });
        const sectionEntries: SectionLookupEntry[] = dbSections.map((s) => ({
          sectionId: s.id,
          sectionCode: s.code,
          sectionName: s.name,
          departmentId: s.departmentId,
          departmentCode: s.department.code,
          programmeCode: s.programme.code,
          programmeName: s.programme.name,
          academicYearLabel: s.semester.academicYear.code,
          semesterLabel: s.semester.code,
          semesterNumber: s.semester.semesterNumber,
          semesterStartYmd: s.semester.startDate.toISOString().slice(0, 10),
          semesterEndYmd: s.semester.endDate.toISOString().slice(0, 10),
          archived: Boolean(s.archivedAt),
        }));

        const dbStudents = await tx.student.findMany({
          include: {
            enrolments: {
              where: { effectiveTo: null },
              take: 1,
            },
            parentContact: true,
          },
        });
        const existingStudents: ExistingStudentSnapshot[] = dbStudents.map((st) => ({
          studentId: st.id,
          userId: st.userId,
          admissionNo: st.admissionNo,
          fullName: st.fullName,
          email: st.email,
          phone: st.phone,
          status: st.status as ExistingStudentSnapshot['status'],
          activeEnrolmentId: st.enrolments[0]?.id ?? null,
          activeSectionId: st.enrolments[0]?.sectionId ?? null,
          activeRollNoInSection: st.enrolments[0]?.rollNoInSection ?? null,
          activeEffectiveFromYmd: st.enrolments[0]?.effectiveFrom.toISOString().slice(0, 10) ?? null,
          parentName: st.parentContact?.parentName ?? null,
          parentPhone: st.parentContact?.parentPhone ?? null,
        }));

        const rollOwners = new Map<string, string>();
        for (const st of existingStudents) {
          if (st.activeSectionId && st.activeRollNoInSection) {
            rollOwners.set(
              `${st.activeSectionId}:${ciKey(st.activeRollNoInSection)}`,
              ciKey(st.admissionNo),
            );
          }
        }
        return { sectionEntries, existingStudents, rollOwners };
      });

      const mappedRows = extractMappedRowsFromMatrix(cellMatrix, headerRowIndex, headers);
      if (mappedRows.length > IMPORT_LIMITS.MAX_ROWS) {
        throw new WorkbookSecurityError(
          'WORKBOOK_ROW_LIMIT_EXCEEDED',
          `Import exceeds maximum ${IMPORT_LIMITS.MAX_ROWS} data rows.`,
        );
      }

      const defaultEff =
        input.effectiveFrom ??
        lookup.sectionEntries.find((s) => s.sectionId === job.section_id)?.semesterStartYmd ??
        new Date().toISOString().slice(0, 10);

      const summary = validateStudentRosterRows({
        sheetName,
        rows: mappedRows,
        columnMap,
        sections: lookup.sectionEntries,
        existingStudents: lookup.existingStudents,
        existingSectionRollOwners: lookup.rollOwners,
        duplicateInFilePolicy: input.duplicateInFilePolicy,
        existingStudentPolicy: input.existingStudentPolicy,
        dateOrder: input.dateOrder,
        defaultEffectiveFromYmd: defaultEff,
      });

      let errorWbKey: string | null = null;
      if (summary.errorWorkbookRows.length > 0) {
        const errBuf = await buildErrorWorkbookBuffer(summary.errorWorkbookRows);
        errorWbKey = `imports/${job.id}/error-workbook.xlsx`;
        await this.storage.putObject(errorWbKey, errBuf);
      }

      if (input.saveTemplateName) {
        await this.createMapping(
          auth,
          {
            departmentId: job.department_id,
            sectionId: job.section_id,
            templateName: input.saveTemplateName,
            sourceSignature: normalizeHeaderLabel(headers.join('|')),
            columnMap,
          },
          correlationId,
        );
      }

      await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
        await tx.$executeRaw`
          UPDATE public.import_jobs
          SET sheet_name = ${sheetName}::text, header_row_index = ${headerRowIndex}::integer
          WHERE id = ${job.id}::uuid
        `.catch(() => undefined); // read-only for attendpro_app; #46 updates status + snapshots safely
        await tx.$queryRaw`
          SELECT * FROM public.app_import_finalize_validation(
            ${job.id}::uuid,
            'FINALIZE_VALIDATION'::text,
            ${loaded.convertedXlsxStorageKey}::text,
            ${loaded.convertedXlsxSha256}::text,
            ${errorWbKey}::text,
            ${JSON.stringify(summary.stagedRows)}::jsonb,
            true,
            NULL::text,
            ${correlationId}::text
          )
        `;
      });

      const updatedJob = await this.getAccessibleJobRow(auth, job.id);
      return {
        job: this.mapJobDto(updatedJob),
        summary: {
          totalRows: summary.totalRows,
          createCount: summary.createCount,
          updateCount: summary.updateCount,
          noopCount: summary.noopCount,
          rejectedCount: summary.rejectedCount,
          warningCount: summary.warningCount,
          errorWorkbookAvailable: Boolean(errorWbKey),
        },
        sampleRows: summary.stagedRows.slice(0, 50),
      };
    } catch (err) {
      if (err instanceof WorkbookSecurityError) {
        await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
          tx.$queryRaw`
            SELECT * FROM public.app_import_finalize_validation(
              ${job.id}::uuid, 'FINALIZE_VALIDATION'::text, NULL::text, NULL::text,
              NULL::text, NULL::jsonb, false, ${err.code}::text, ${correlationId}::text
            )
          `,
        );
        await this.storage.deleteObject(job.source_storage_key).catch(() => undefined);
      }
      rethrowImportError(err);
    }
  }

  async downloadErrorWorkbook(auth: AuthContext, jobId: string): Promise<{ filename: string; buffer: Buffer }> {
    const job = await this.getAccessibleJobRow(auth, jobId);
    if (!job.error_workbook_storage_key) {
      throw new NotFoundException({
        code: 'ERROR_WORKBOOK_NOT_FOUND',
        message: 'No error workbook exists for this import job.',
      });
    }
    const buffer = await this.storage.getObject(job.error_workbook_storage_key);
    return {
      filename: `attendpro-import-errors-${job.id.slice(0, 8)}.xlsx`,
      buffer,
    };
  }

  async commitJob(
    auth: AuthContext,
    jobId: string,
    input: CommitImportInput,
    correlationId: string,
    options?: { executeInline?: boolean },
  ) {
    const existingJob = await this.getAccessibleJobRow(auth, jobId);
    try {
      const resRows = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
        tx.$queryRaw<Array<{ outcome: string; job_id: string; job_status: ImportJobStatus; error_code: string | null }>>`
          SELECT * FROM public.app_import_claim_commit_key(
            ${jobId}::uuid,
            ${input.commitIdempotencyKey}::text,
            ${correlationId}::text,
            ${input.batchSize}::integer
          )
        `,
      );
      const claim = resRows[0]!;
      if (claim.outcome === 'REPLAY') {
        const latest = await this.getAccessibleJobRow(auth, jobId);
        return { replayed: true, job: this.mapJobDto(latest) };
      }
      if (claim.outcome !== 'QUEUED') {
        throw new ConflictException({
          code: claim.error_code || 'COMMIT_CONFLICT',
          message: `Cannot queue commit for import job (${claim.error_code ?? claim.outcome}).`,
        });
      }

      if (options?.executeInline) {
        await this.processor.executeCommitInBatches(
          existingJob.id,
          correlationId,
          { userId: auth.userId, activeRole: auth.activeRole },
          input.batchSize,
        );
      } else {
        await this.queue.enqueueCommit(existingJob.id, correlationId, input.batchSize);
      }

      const finalJob = await this.getAccessibleJobRow(auth, jobId);
      return { replayed: false, job: this.mapJobDto(finalJob) };
    } catch (err) {
      rethrowImportError(err);
    }
  }

  async retryCommitJob(
    auth: AuthContext,
    jobId: string,
    correlationId: string,
    options?: { executeInline?: boolean },
  ) {
    const job = await this.getAccessibleJobRow(auth, jobId);
    try {
      const resRows = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
        tx.$queryRaw<Array<{ outcome: string; new_status: ImportJobStatus; error_code: string | null }>>`
          SELECT outcome, new_status, error_code FROM public.app_import_commit_batch(
            ${jobId}::uuid, 'RETRY_INIT'::text, ARRAY[]::uuid[], ${correlationId}::text
          )
        `,
      );
      const res = resRows[0]!;
      if (res.outcome !== 'OK') {
        throw new ConflictException({
          code: res.error_code || 'COMMIT_RETRY_REJECTED',
          message: `Commit retry rejected (${res.error_code ?? res.outcome}).`,
        });
      }
      if (options?.executeInline) {
        await this.processor.executeCommitInBatches(
          job.id,
          correlationId,
          { userId: auth.userId, activeRole: auth.activeRole },
          job.batch_size,
        );
      } else {
        await this.queue.enqueueCommit(job.id, correlationId, job.batch_size);
      }
      const updated = await this.getAccessibleJobRow(auth, jobId);
      return { job: this.mapJobDto(updated) };
    } catch (err) {
      rethrowImportError(err);
    }
  }

  async requestManualRescan(
    auth: AuthContext,
    jobId: string,
    correlationId: string,
    options?: { executeInline?: boolean },
  ) {
    this.assertImportRole(auth);
    if (auth.activeRole !== Role.MAIN_ADMIN && auth.activeRole !== Role.HOD) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Manual rescan is restricted to MAIN_ADMIN and department HOD.',
      });
    }
    try {
      const resRows = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
        tx.$queryRaw<Array<{ ok: boolean; error_code: string | null; new_status: ImportJobStatus | null; manual_rescan_count: number }>>`
          SELECT * FROM public.app_import_request_manual_rescan(${jobId}::uuid, ${correlationId}::text)
        `,
      );
      const res = resRows[0]!;
      if (!res.ok) {
        if (res.error_code === 'JOB_NOT_FOUND') {
          throw new NotFoundException({ code: 'IMPORT_JOB_NOT_FOUND', message: 'Import job not found.' });
        }
        throw new ConflictException({
          code: res.error_code || 'MANUAL_RESCAN_REJECTED',
          message: `Manual rescan rejected (${res.error_code}).`,
        });
      }

      if (options?.executeInline) {
        await this.processor.runScanForJob(
          jobId,
          correlationId,
          { userId: auth.userId, activeRole: auth.activeRole },
          { skipAutoRetrySchedule: true },
        );
      } else {
        await this.queue.enqueueScan(jobId, correlationId, 0);
      }

      const updated = await this.getAccessibleJobRow(auth, jobId);
      return { job: this.mapJobDto(updated) };
    } catch (err) {
      rethrowImportError(err);
    }
  }

  /**
   * Whole-job atomic rollback via TX-A (`#50`) + `RollbackConflictAbortSentinel` -> TX-B durable conflict audit `(305)`.
   */
  async rollbackJob(auth: AuthContext, jobId: string, input: RollbackImportInput, correlationId: string) {
    this.assertImportRole(auth);
    try {
      const rbRes = await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
        const rows = await tx.$queryRaw<
          Array<{
            outcome: string;
            conflict_fingerprint: string | null;
            conflicts_json: unknown[] | null;
            scope_department_id: string | null;
            deleted_students: number;
            restored_students: number;
          }>
        >`
          SELECT * FROM public.app_import_rollback_job(
            ${jobId}::uuid,
            ${input.reason}::text,
            ${correlationId}::text
          )
        `;
        const row = rows[0]!;
        if (row.outcome === 'CONFLICT') {
          throw new RollbackConflictAbortSentinel(
            row.conflict_fingerprint || 'conflict',
            Array.isArray(row.conflicts_json) ? row.conflicts_json : [],
            row.scope_department_id,
          );
        }
        return row;
      });

      const updated = await this.getAccessibleJobRow(auth, jobId);
      return {
        outcome: 'ROLLED_BACK',
        deletedStudents: rbRes.deleted_students,
        restoredStudents: rbRes.restored_students,
        job: this.mapJobDto(updated),
      };
    } catch (err) {
      if (!(err instanceof RollbackConflictAbortSentinel)) {
        rethrowImportError(err);
      }

      // TX-A rolled back and closed completely; open TX-B strictly for durable conflict audit under lock (305)
      try {
        await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (txB) => {
          const lockKey = `${jobId}:${err.conflictFingerprint}`;
          await txB.$executeRaw`
            SELECT pg_catalog.pg_advisory_xact_lock(305, pg_catalog.hashtext(${lockKey}))
          `;
          const cutoff = new Date(Date.now() - 60_000);
          const dupCheck = await txB.$queryRaw<Array<{ cnt: number }>>`
            SELECT count(*)::integer AS cnt
            FROM public.audit_events
            WHERE entity_type = 'import_job'
              AND entity_id = ${jobId}::text
              AND action = 'import.rollback_conflict'
              AND created_at >= ${cutoff}::timestamptz
              AND new_json->>'conflictFingerprint' = ${err.conflictFingerprint}::text
          `;
          if ((dupCheck[0]?.cnt ?? 0) === 0) {
            await this.audit.recordInTx(txB, {
              actorId: auth.userId,
              actorRole: auth.activeRole,
              entityType: 'import_job',
              entityId: jobId,
              scopeDepartmentId: err.scopeDepartmentId,
              action: 'import.rollback_conflict',
              reason: input.reason,
              newJson: {
                conflictFingerprint: err.conflictFingerprint,
                conflicts: err.conflicts,
              },
              correlationId,
            });
          }
        });
      } catch {
        throw new InternalServerErrorException({
          code: 'ROLLBACK_AUDIT_FAILED',
          message: 'Rollback conflict occurred and durable audit persistence failed.',
        });
      }

      throw new ConflictException({
        code: 'ROLLBACK_CONFLICT',
        message: 'Whole-job rollback aborted cleanly due to post-import state or linked accounts.',
        conflicts: err.conflicts,
      });
    }
  }

  /**
   * Explicit MAIN_ADMIN-only opt-in student activation invitations:
   * `tx_invite` acquires (301), verifies non-rolled-back status, creates M1 users/roles/tokens + links rows atomically
   * BEFORE dispatching any Mailpit/SMTP email.
   */
  async triggerInvites(
    auth: AuthContext,
    jobId: string,
    input: TriggerImportInvitesInput,
    correlationId: string,
  ) {
    if (auth.activeRole !== Role.MAIN_ADMIN) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Student account invitations are restricted to MAIN_ADMIN.',
      });
    }
    if (!input.confirmOptIn) {
      throw new UnprocessableEntityException({
        code: 'INVITE_OPT_IN_REQUIRED',
        message: 'Explicit opt-in confirmation is required to invite student accounts.',
      });
    }

    const preparedDispatches: Array<{
      rowId: string;
      email: string | null;
      fullName: string;
      rawToken: string;
    }> = [];

    try {
      await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
        await tx.$executeRaw`
          SELECT pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(${jobId}::text))
        `;

        const jobs = await tx.$queryRaw<DbImportJobRow[]>`
          SELECT * FROM public.import_jobs WHERE id = ${jobId}::uuid FOR UPDATE
        `;
        const job = jobs[0];
        if (!job) {
          throw new NotFoundException({ code: 'IMPORT_JOB_NOT_FOUND', message: 'Import job not found.' });
        }
        if (['ROLLED_BACK', 'PARTIAL_FINALIZED', 'CLEANED_UP'].includes(job.status) || job.rolled_back_at) {
          throw new ConflictException({
            code: `JOB_ALREADY_${job.status}`,
            message: `Cannot provision invitations for job in status ${job.status}.`,
          });
        }
        if (job.status !== 'COMPLETED' && job.status !== 'PARTIAL_FAILED') {
          throw new ConflictException({
            code: 'JOB_NOT_INVITE_ELIGIBLE',
            message: 'Invitations require COMPLETED or PARTIAL_FAILED job.',
          });
        }

        const candidateRows = await tx.$queryRaw<
          Array<{
            id: string;
            student_id: string | null;
            admission_no: string;
            department_id: string | null;
          }>
        >`
          SELECT ir.id, ir.student_id, ir.admission_no, ir.department_id
          FROM public.import_rows ir
          WHERE ir.job_id = ${jobId}::uuid
            AND ir.commit_outcome IN ('APPLIED_CREATE', 'APPLIED_UPDATE')
            AND ir.invited_user_id IS NULL
            AND ir.student_id IS NOT NULL
          ORDER BY ir.row_number ASC
          FOR UPDATE
        `;

        const filtered =
          input.rowIds && input.rowIds.length > 0
            ? candidateRows.filter((r) => input.rowIds!.includes(r.id))
            : candidateRows;

        const sortedStudentIds = [...new Set(filtered.map((r) => r.student_id!))].sort();
        const studentMap = new Map<
          string,
          { id: string; userId: string | null; fullName: string; email: string | null; phone: string | null }
        >();
        for (const sid of sortedStudentIds) {
          const stRows = await tx.$queryRaw<
            Array<{
              id: string;
              user_id: string | null;
              full_name: string;
              email: string | null;
              phone: string | null;
            }>
          >`
            SELECT id, user_id, full_name, email, phone FROM public.students WHERE id = ${sid}::uuid FOR UPDATE
          `;
          if (stRows[0]) {
            studentMap.set(sid, {
              id: stRows[0].id,
              userId: stRows[0].user_id,
              fullName: stRows[0].full_name,
              email: stRows[0].email,
              phone: stRows[0].phone,
            });
          }
        }

        const now = new Date();
        const expiresAt = new Date(now.getTime() + AUTH_POLICY.ACTIVATION_TTL_HOURS * 60 * 60 * 1000);
        const linksPayload: Array<{ rowId: string; userId: string }> = [];

        for (const r of filtered) {
          const st = studentMap.get(r.student_id!);
          if (!st || st.userId !== null) {
            continue;
          }

          const existingById = await this.db.pool.query<{ user_id: string }>(
            'SELECT user_id FROM public.auth_lookup_login_identity($1)',
            [normalizeIdentifierPreserveLeadingZeros(r.admission_no)],
          );
          if (existingById.rows.length > 0) {
            continue;
          }

          const rawToken = this.crypto.generateToken(32);
          const tokenHash = this.crypto.sha256Hex(rawToken);
          const user = await tx.user.create({
            data: {
              institutionalId: normalizeIdentifierPreserveLeadingZeros(r.admission_no),
              fullName: st.fullName,
              email: st.email,
              phone: st.phone,
              status: 'INVITED',
              lastActiveRole: Role.STUDENT,
            },
          });

          await tx.roleAssignment.create({
            data: {
              userId: user.id,
              role: Role.STUDENT,
              scopeType: ScopeType.SELF,
              scopeId: user.id,
              validFrom: now,
              grantedById: auth.userId,
            },
          });

          await tx.activationToken.create({
            data: {
              userId: user.id,
              tokenHash,
              issuedById: auth.userId,
              expiresAt,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'User',
            entityId: user.id,
            scopeDepartmentId: r.department_id,
            action: 'user.invited',
            newJson: {
              institutionalId: user.institutionalId,
              importJobId: jobId,
              roles: [{ role: 'STUDENT', scopeType: 'SELF' }],
            },
            correlationId,
          });

          linksPayload.push({ rowId: r.id, userId: user.id });
          preparedDispatches.push({
            rowId: r.id,
            email: st.email,
            fullName: st.fullName,
            rawToken,
          });
        }

        if (linksPayload.length > 0) {
          const linkOut = await tx.$queryRaw<Array<{ ok: boolean; error_code: string | null }>>`
            SELECT ok, error_code FROM public.app_import_mark_invites_provisioned(
              ${jobId}::uuid,
              'LINK_PRE_EMAIL'::text,
              ${JSON.stringify(linksPayload)}::jsonb,
              ${correlationId}::text
            )
          `;
          if (!linkOut[0]?.ok) {
            throw new ConflictException({
              code: linkOut[0]?.error_code || 'INVITE_PROVISION_CONFLICT',
              message: 'Invitation provisioning conflicted with import job state.',
            });
          }
        }
      });

      // ONLY after tx_invite commits atomically, send activation emails and record delivery outcomes
      const deliveryResults: Array<{ rowId: string; status: string; error?: string }> = [];
      for (const item of preparedDispatches) {
        if (!item.email) {
          deliveryResults.push({ rowId: item.rowId, status: 'INVITE_CREATED' });
          continue;
        }
        try {
          await this.mail.sendInviteEmail({
            to: item.email,
            fullName: item.fullName,
            activationUrl: `${this.webOrigin()}/activate/${item.rawToken}`,
            expiresHours: AUTH_POLICY.ACTIVATION_TTL_HOURS,
          });
          deliveryResults.push({ rowId: item.rowId, status: 'EMAIL_SENT' });
        } catch (mailErr) {
          deliveryResults.push({
            rowId: item.rowId,
            status: 'EMAIL_FAILED',
            error: mailErr instanceof Error ? mailErr.message : 'SMTP dispatch error',
          });
        }
      }

      if (deliveryResults.length > 0) {
        await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
          tx.$queryRaw`
            SELECT * FROM public.app_import_mark_invites_provisioned(
              ${jobId}::uuid,
              'RECORD_EMAIL_DELIVERY'::text,
              ${JSON.stringify(deliveryResults)}::jsonb,
              ${correlationId}::text
            )
          `,
        );
      }

      return {
        provisionedCount: preparedDispatches.length,
        emailedCount: deliveryResults.filter((d) => d.status === 'EMAIL_SENT').length,
      };
    } catch (err) {
      rethrowImportError(err);
    }
  }
}

import { z } from 'zod';
import { UuidSchema, YmdDateSchema } from './structure.js';

export const IMPORT_LIMITS = {
  MAX_FILE_BYTES: 10 * 1024 * 1024,
  MAX_ROWS: 20_000,
  MAX_SHEETS: 40,
  MAX_UNCOMPRESSED_ZIP_BYTES: 50 * 1024 * 1024,
  MAX_ZIP_COMPRESSION_RATIO: 100,
  HEADER_SCAN_MAX_ROWS: 30,
  DEFAULT_COMMIT_BATCH_SIZE: 250,
  MAX_AUTO_SCAN_ATTEMPTS: 5,
  MAX_MANUAL_RESCAN_COUNT: 2,
  SCAN_RECOVERY_WINDOW_HOURS: 24,
  ROLLBACK_WINDOW_HOURS: 24,
  STAGING_TTL_DAYS: 7,
  COMMIT_RECOVERY_TTL_DAYS: 7,
  COMMIT_KEY_RESERVATION_DAYS: 7,
  ARTIFACT_RETENTION_DAYS: 90,
} as const;

export const ImportJobStatusSchema = z.enum([
  'UPLOADED',
  'SCANNING',
  'SCAN_UNAVAILABLE_RETRYABLE',
  'SCAN_RETRY_EXHAUSTED',
  'VALIDATING',
  'VALIDATED',
  'QUEUED',
  'COMMITTING',
  'COMPLETED',
  'PARTIAL_FAILED',
  'PARTIAL_FINALIZED',
  'FAILED_COMMIT_RETRYABLE',
  'FAILED_PERMANENT',
  'ROLLED_BACK',
  'CLEANED_UP',
]);
export type ImportJobStatus = z.infer<typeof ImportJobStatusSchema>;

export const ImportScanStatusSchema = z.enum([
  'SCAN_PENDING',
  'SCAN_PASSED',
  'SCAN_FAILED',
  'SCAN_UNAVAILABLE',
]);
export type ImportScanStatus = z.infer<typeof ImportScanStatusSchema>;

export const ImportRowActionKindSchema = z.enum(['CREATE', 'UPDATE', 'NOOP', 'REJECTED']);
export type ImportRowActionKind = z.infer<typeof ImportRowActionKindSchema>;

export const ImportRowCommitOutcomeSchema = z.enum([
  'PENDING',
  'APPLIED_CREATE',
  'APPLIED_UPDATE',
  'SKIPPED_NOOP',
  'FAILED_ROW',
  'EXPIRED_UNCOMMITTED',
  'ROLLED_BACK',
]);
export type ImportRowCommitOutcome = z.infer<typeof ImportRowCommitOutcomeSchema>;

export const ImportCanonicalFieldSchema = z.enum([
  'admission_no',
  'roll_no',
  'full_name',
  'first_name',
  'last_name',
  'email',
  'student_phone',
  'parent_name',
  'parent_phone',
  'programme',
  'department_code',
  'section',
  'year',
  'semester',
  'batch_group',
  'status',
]);
export type ImportCanonicalField = z.infer<typeof ImportCanonicalFieldSchema>;

export const DuplicateInFilePolicySchema = z.enum(['KEEP_FIRST', 'KEEP_LAST', 'FIX_FILE']);
export type DuplicateInFilePolicy = z.infer<typeof DuplicateInFilePolicySchema>;

export const ExistingStudentPolicySchema = z.enum(['SKIP', 'UPDATE_MAPPED']);
export type ExistingStudentPolicy = z.infer<typeof ExistingStudentPolicySchema>;

export const DateOrderPreferenceSchema = z.enum(['DMY', 'MDY', 'ISO']);
export type DateOrderPreference = z.infer<typeof DateOrderPreferenceSchema>;

export const ColumnMappingEntrySchema = z
  .object({
    sourceHeader: z.string().trim().min(1).max(160),
    targetField: ImportCanonicalFieldSchema.nullable(),
  })
  .strict();

export const CreateImportMappingSchema = z
  .object({
    departmentId: UuidSchema.nullable().optional(),
    sectionId: UuidSchema.nullable().optional(),
    templateName: z.string().trim().min(2).max(120),
    sourceSignature: z.string().trim().max(128).nullable().optional(),
    columnMap: z.array(ColumnMappingEntrySchema).min(1).max(60),
  })
  .strict();
export type CreateImportMappingInput = z.infer<typeof CreateImportMappingSchema>;

export const UpdateImportMappingSchema = z
  .object({
    templateName: z.string().trim().min(2).max(120).optional(),
    columnMap: z.array(ColumnMappingEntrySchema).min(1).max(60).optional(),
    archive: z.boolean().optional(),
  })
  .strict();
export type UpdateImportMappingInput = z.infer<typeof UpdateImportMappingSchema>;

export const ValidateImportSchema = z
  .object({
    sheetName: z.string().trim().min(1).max(120).optional(),
    headerRowIndex: z.number().int().min(0).max(IMPORT_LIMITS.HEADER_SCAN_MAX_ROWS - 1).optional(),
    mappingId: UuidSchema.nullable().optional(),
    columnMap: z.array(ColumnMappingEntrySchema).min(1).max(60).optional(),
    duplicateInFilePolicy: DuplicateInFilePolicySchema.default('FIX_FILE'),
    existingStudentPolicy: ExistingStudentPolicySchema.default('SKIP'),
    dateOrder: DateOrderPreferenceSchema.optional(),
    effectiveFrom: YmdDateSchema.optional(),
    saveTemplateName: z.string().trim().min(2).max(120).optional(),
  })
  .strict();
export type ValidateImportInput = z.infer<typeof ValidateImportSchema>;

export const CommitImportSchema = z
  .object({
    commitIdempotencyKey: z.string().trim().min(8).max(128),
    batchSize: z.number().int().min(10).max(500).default(IMPORT_LIMITS.DEFAULT_COMMIT_BATCH_SIZE),
  })
  .strict();
export type CommitImportInput = z.infer<typeof CommitImportSchema>;

export const RollbackImportSchema = z
  .object({
    reason: z.string().trim().min(3).max(300),
  })
  .strict();
export type RollbackImportInput = z.infer<typeof RollbackImportSchema>;

export const TriggerImportInvitesSchema = z
  .object({
    confirmOptIn: z.literal(true),
    rowIds: z.array(UuidSchema).max(20_000).optional(),
  })
  .strict();
export type TriggerImportInvitesInput = z.infer<typeof TriggerImportInvitesSchema>;

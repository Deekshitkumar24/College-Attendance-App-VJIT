import { z } from 'zod';

const YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const YmdDateSchema = z.string().trim().regex(YMD_REGEX, 'Expected YYYY-MM-DD date.');
export const UuidSchema = z.string().uuid();

export const WorkingDaySchema = z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']);

export const InitInstitutionSchema = z
  .object({
    institutionName: z.string().trim().min(2).max(200),
    shortName: z.string().trim().min(1).max(32).nullable().optional(),
    letterheadHeader: z.string().trim().max(500).nullable().optional(),
    letterheadFooter: z.string().trim().max(500).nullable().optional(),
    workingDays: z.array(WorkingDaySchema).min(1).max(7).default(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']),
    periodsPerDay: z.number().int().min(1).max(12).default(8),
    baselineEffectiveFrom: YmdDateSchema,
  })
  .strict();
export type InitInstitutionInput = z.infer<typeof InitInstitutionSchema>;

export const UpdateInstitutionSchema = z
  .object({
    institutionName: z.string().trim().min(2).max(200).optional(),
    shortName: z.string().trim().min(1).max(32).nullable().optional(),
    letterheadHeader: z.string().trim().max(500).nullable().optional(),
    letterheadFooter: z.string().trim().max(500).nullable().optional(),
    workingDays: z.array(WorkingDaySchema).min(1).max(7).optional(),
    periodsPerDay: z.number().int().min(1).max(12).optional(),
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict(); // Strictly omits logoStorageKey & timezone while Q-09 / Q-15 remain OPEN
export type UpdateInstitutionInput = z.infer<typeof UpdateInstitutionSchema>;

export const StatusCodeSchema = z.enum([
  'PRESENT',
  'LATE',
  'LEFT_EARLY',
  'OD',
  'EXCUSED',
  'ABSENT',
  'NOT_RECORDED',
]);
export const StatusCountsAsSchema = z.enum(['ATTENDED', 'ABSENT', 'EXCLUDED', 'BLOCKING']);

export const CreateStatusVersionSchema = z
  .object({
    code: StatusCodeSchema,
    label: z.string().trim().min(1).max(80),
    countsAs: StatusCountsAsSchema,
    weight: z.number().min(0).max(1).nullable(),
    effectiveFrom: YmdDateSchema,
    reason: z.string().trim().min(3).max(300),
  })
  .strict();
export type CreateStatusVersionInput = z.infer<typeof CreateStatusVersionSchema>;

export const CreateDepartmentSchema = z
  .object({
    code: z.string().trim().min(1).max(32),
    name: z.string().trim().min(2).max(160),
  })
  .strict();

export const UpdateDepartmentSchema = z
  .object({
    code: z.string().trim().min(1).max(32).optional(),
    name: z.string().trim().min(2).max(160).optional(),
    archive: z.boolean().optional(),
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict();

export const AssignHodSchema = z
  .object({
    userId: UuidSchema,
    reason: z.string().trim().min(3).max(300),
    validTo: YmdDateSchema.nullable().optional(),
  })
  .strict();

export const ReasonOnlySchema = z
  .object({
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

export const DelegateCapabilitySchema = z.enum([
  'manage_programmes',
  'manage_sections',
  'manage_section_incharges',
  'manage_subjects_and_offerings',
  'manage_allocations',
  'manage_holidays',
  'manage_student_profile',
  'transfer_student',
  'view_structure',
]);

export const CreateDelegateSchema = z
  .object({
    userId: UuidSchema,
    capabilities: z.array(DelegateCapabilitySchema).min(1).max(9),
    validFrom: YmdDateSchema,
    validTo: YmdDateSchema,
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

export const CreateProgrammeSchema = z
  .object({
    departmentId: UuidSchema,
    code: z.string().trim().min(1).max(32),
    name: z.string().trim().min(2).max(160),
    durationSemesters: z.number().int().min(1).max(16).default(8),
  })
  .strict();

export const UpdateProgrammeSchema = z
  .object({
    code: z.string().trim().min(1).max(32).optional(),
    name: z.string().trim().min(2).max(160).optional(),
    durationSemesters: z.number().int().min(1).max(16).optional(),
    archive: z.boolean().optional(),
  })
  .strict();

export const CreateAcademicYearSchema = z
  .object({
    code: z.string().trim().min(2).max(32),
    name: z.string().trim().min(2).max(120),
    startDate: YmdDateSchema,
    endDate: YmdDateSchema,
  })
  .strict();

export const CreateSemesterSchema = z
  .object({
    academicYearId: UuidSchema,
    code: z.string().trim().min(1).max(32),
    name: z.string().trim().min(2).max(120),
    semesterNumber: z.number().int().min(1).max(16),
    startDate: YmdDateSchema,
    endDate: YmdDateSchema,
  })
  .strict();

export const CreateSectionSchema = z
  .object({
    departmentId: UuidSchema,
    programmeId: UuidSchema,
    academicYearId: UuidSchema,
    semesterId: UuidSchema,
    code: z.string().trim().min(1).max(32),
    name: z.string().trim().min(2).max(120),
    primaryInchargeId: UuidSchema.nullable().optional(),
    coInchargeId: UuidSchema.nullable().optional(),
  })
  .strict();

export const UpdateSectionInchargesSchema = z
  .object({
    primaryInchargeId: UuidSchema.nullable().optional(),
    coInchargeId: UuidSchema.nullable().optional(),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

export const UpsertSubgroupConfigSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('ROLL_RANGE'),
      batchAStart: z.string().trim().min(1).max(40),
      batchAEnd: z.string().trim().min(1).max(40),
      batchBStart: z.string().trim().min(1).max(40),
      batchBEnd: z.string().trim().min(1).max(40),
    })
    .strict(),
  z
    .object({
      mode: z.literal('IMPORT_COLUMN'),
      importColumnName: z.string().trim().min(1).max(64),
      batchAValue: z.string().trim().min(1).max(64),
      batchBValue: z.string().trim().min(1).max(64),
    })
    .strict(),
]);

export const SubjectTypeSchema = z.enum(['THEORY', 'LAB', 'ELECTIVE', 'OTHER']);
export const SubgroupCodeSchema = z.enum(['ALL', 'BATCH_A', 'BATCH_B']);

export const CreateSubjectSchema = z
  .object({
    departmentId: UuidSchema,
    programmeId: UuidSchema.nullable().optional(),
    code: z.string().trim().min(1).max(32),
    name: z.string().trim().min(2).max(160),
    subjectType: SubjectTypeSchema.default('THEORY'),
  })
  .strict();

export const CreateOfferingSchema = z
  .object({
    sectionId: UuidSchema,
    subjectId: UuidSchema,
    subgroupCode: SubgroupCodeSchema.default('ALL'),
  })
  .strict();

export const CreateFacultyAllocationSchema = z
  .object({
    subjectOfferingId: UuidSchema,
    facultyUserId: UuidSchema,
    isPrimary: z.boolean().default(true),
    validFrom: YmdDateSchema,
    validTo: YmdDateSchema,
  })
  .strict();

export const CreateHolidaySchema = z
  .object({
    scopeType: z.enum(['INSTITUTION', 'DEPARTMENT']),
    departmentId: UuidSchema.nullable().optional(),
    title: z.string().trim().min(2).max(160),
    reason: z.string().trim().min(3).max(300),
    startDate: YmdDateSchema,
    endDate: YmdDateSchema,
  })
  .strict();

export const StudentStatusSchema = z.enum(['ACTIVE', 'INACTIVE', 'GRADUATED', 'WITHDRAWN']);

export const CreateStudentSchema = z
  .object({
    admissionNo: z.string().trim().min(1).max(64),
    fullName: z.string().trim().min(2).max(160),
    email: z.string().trim().email().nullable().optional(),
    phone: z.string().trim().min(6).max(24).nullable().optional(),
    status: StudentStatusSchema.default('ACTIVE'),
    sectionId: UuidSchema,
    rollNoInSection: z.string().trim().min(1).max(40),
    effectiveFrom: YmdDateSchema,
    parentName: z.string().trim().min(2).max(160).nullable().optional(),
    parentPhone: z.string().trim().min(6).max(24).nullable().optional(),
  })
  .strict();

export const UpdateStudentSchema = z
  .object({
    fullName: z.string().trim().min(2).max(160).optional(),
    email: z.string().trim().email().nullable().optional(),
    phone: z.string().trim().min(6).max(24).nullable().optional(),
    status: StudentStatusSchema.optional(),
    rollNoInSection: z.string().trim().min(1).max(40).optional(),
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict(); // Strictly forbids admissionNo mutations!

export const UpdateParentContactSchema = z
  .object({
    parentName: z.string().trim().min(2).max(160).nullable().optional(),
    parentPhone: z.string().trim().min(6).max(24).nullable().optional(),
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict();

export const LinkStudentUserSchema = z
  .object({
    userId: UuidSchema.nullable(),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

export const TransferStudentSchema = z
  .object({
    targetSectionId: UuidSchema,
    rollNoInSection: z.string().trim().min(1).max(40),
    effectiveFrom: YmdDateSchema,
    reason: z.string().trim().min(3).max(300),
    idempotencyKey: z.string().trim().min(4).max(128).optional(),
  })
  .strict();

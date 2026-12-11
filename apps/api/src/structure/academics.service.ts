import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { validateSubgroupConfig, type SubgroupConfigInput } from '@attendpro/domain';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DelegateAccessService } from './delegate-access.service.js';
import { assertNonExamCaller, rethrowPgStructureError } from './structure-utils.js';

@Injectable()
export class AcademicsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly delegateAccess: DelegateAccessService,
  ) {}

  async listProgrammes(auth: AuthContext, departmentId?: string) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.programme.findMany({
        where: departmentId ? { departmentId } : undefined,
        orderBy: { code: 'asc' },
      }),
    );
  }

  async createProgramme(
    auth: AuthContext,
    input: { departmentId: string; code: string; name: string; durationSemesters: number },
    correlationId: string,
  ) {
    const mode = await this.delegateAccess.assertCanActOnDepartment({
      auth,
      departmentId: input.departmentId,
      m1Capability: 'ORG_TERM_WRITE',
      delegateCapability: 'manage_programmes',
      correlationId,
    });

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          if (mode === 'DELEGATE') {
            const ok = await this.delegateAccess.lockActiveDelegateInTx(
              tx,
              auth,
              input.departmentId,
              'manage_programmes',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const created = await tx.programme.create({
            data: {
              departmentId: input.departmentId,
              code: input.code.trim(),
              name: input.name.trim(),
              durationSemesters: input.durationSemesters,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'programme',
            entityId: created.id,
            scopeDepartmentId: input.departmentId,
            action: 'programme.created',
            newJson: { code: created.code, name: created.name },
            correlationId,
          });

          return created;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async listAcademicYears(auth: AuthContext) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.academicYear.findMany({
        orderBy: { startDate: 'desc' },
        include: { semesters: { orderBy: { semesterNumber: 'asc' } } },
      }),
    );
  }

  async createAcademicYear(
    auth: AuthContext,
    input: { code: string; name: string; startDate: string; endDate: string },
    correlationId: string,
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      if (auth.activeRole === 'FACULTY' || auth.activeRole === 'INCHARGE') {
        await this.delegateAccess.commitCapabilityDeniedAudit(
          auth,
          auth.assignments.find((a) => a.scopeType === 'DEPARTMENT')?.scopeId ?? null,
          'manage_programmes',
          'ACADEMIC_CALENDAR_NON_DELEGABLE',
          correlationId,
        );
      }
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Academic years are non-delegable and restricted to MAIN_ADMIN.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const created = await tx.academicYear.create({
            data: {
              code: input.code.trim(),
              name: input.name.trim(),
              startDate: new Date(`${input.startDate}T00:00:00.000Z`),
              endDate: new Date(`${input.endDate}T00:00:00.000Z`),
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'academic_year',
            entityId: created.id,
            action: 'academic_year.created',
            newJson: { code: created.code, startDate: input.startDate, endDate: input.endDate },
            correlationId,
          });

          return created;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async createSemester(
    auth: AuthContext,
    input: {
      academicYearId: string;
      code: string;
      name: string;
      semesterNumber: number;
      startDate: string;
      endDate: string;
    },
    correlationId: string,
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      if (auth.activeRole === 'FACULTY' || auth.activeRole === 'INCHARGE') {
        await this.delegateAccess.commitCapabilityDeniedAudit(
          auth,
          auth.assignments.find((a) => a.scopeType === 'DEPARTMENT')?.scopeId ?? null,
          'manage_programmes',
          'ACADEMIC_CALENDAR_NON_DELEGABLE',
          correlationId,
        );
      }
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Semesters are non-delegable and restricted to MAIN_ADMIN.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const created = await tx.semester.create({
            data: {
              academicYearId: input.academicYearId,
              code: input.code.trim(),
              name: input.name.trim(),
              semesterNumber: input.semesterNumber,
              startDate: new Date(`${input.startDate}T00:00:00.000Z`),
              endDate: new Date(`${input.endDate}T00:00:00.000Z`),
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'semester',
            entityId: created.id,
            action: 'semester.created',
            newJson: {
              academicYearId: created.academicYearId,
              code: created.code,
              startDate: input.startDate,
              endDate: input.endDate,
            },
            correlationId,
          });

          return created;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async listSections(auth: AuthContext, departmentId?: string) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.section.findMany({
        where: departmentId ? { departmentId } : undefined,
        orderBy: { code: 'asc' },
        include: { subgroupConfig: true },
      }),
    );
  }

  async createSection(
    auth: AuthContext,
    input: {
      departmentId: string;
      programmeId: string;
      academicYearId: string;
      semesterId: string;
      code: string;
      name: string;
      primaryInchargeId?: string | null;
      coInchargeId?: string | null;
    },
    correlationId: string,
  ) {
    const mode = await this.delegateAccess.assertCanActOnDepartment({
      auth,
      departmentId: input.departmentId,
      m1Capability: 'ORG_SECTION_WRITE',
      delegateCapability: 'manage_sections',
      correlationId,
    });

    if (
      input.primaryInchargeId &&
      input.coInchargeId &&
      input.primaryInchargeId === input.coInchargeId
    ) {
      throw new UnprocessableEntityException({
        code: 'DUPLICATE_INCHARGE',
        message: 'Primary and co-in-charge must be distinct users.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          if (mode === 'DELEGATE') {
            const ok = await this.delegateAccess.lockActiveDelegateInTx(
              tx,
              auth,
              input.departmentId,
              'manage_sections',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const created = await tx.section.create({
            data: {
              departmentId: input.departmentId,
              programmeId: input.programmeId,
              academicYearId: input.academicYearId,
              semesterId: input.semesterId,
              code: input.code.trim(),
              name: input.name.trim(),
              primaryInchargeId: input.primaryInchargeId ?? null,
              coInchargeId: input.coInchargeId ?? null,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'section',
            entityId: created.id,
            scopeDepartmentId: input.departmentId,
            action: 'section.created',
            newJson: {
              code: created.code,
              primaryInchargeId: created.primaryInchargeId,
              coInchargeId: created.coInchargeId,
            },
            correlationId,
          });

          if (created.primaryInchargeId || created.coInchargeId) {
            await this.audit.recordInTx(tx, {
              actorId: auth.userId,
              actorRole: auth.activeRole,
              entityType: 'section',
              entityId: created.id,
              scopeDepartmentId: input.departmentId,
              action: 'section.incharge_assigned',
              newJson: {
                primaryInchargeId: created.primaryInchargeId,
                coInchargeId: created.coInchargeId,
              },
              correlationId,
            });
          }

          return created;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  /**
   * Two-layer binding only: mutates ONLY M2 `sections.primary_incharge_id` / `co_incharge_id`
   * (validated by #32 `trg_validate_section_incharge`); never modifies M1 `role_assignments`.
   */
  async updateSectionIncharges(
    auth: AuthContext,
    sectionId: string,
    input: { primaryInchargeId?: string | null; coInchargeId?: string | null; reason: string },
    correlationId: string,
  ) {
    assertNonExamCaller(auth.activeRole);
    const section = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      (tx) => tx.section.findUnique({ where: { id: sectionId } }),
    );
    if (!section) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Section not found.' });
    }

    const mode = await this.delegateAccess.assertCanActOnDepartment({
      auth,
      departmentId: section.departmentId,
      m1Capability: 'ROLE_ASSIGNMENT_WRITE',
      delegateCapability: 'manage_section_incharges',
      correlationId,
    });

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          if (mode === 'DELEGATE') {
            const ok = await this.delegateAccess.lockActiveDelegateInTx(
              tx,
              auth,
              section.departmentId,
              'manage_section_incharges',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const nextPrimary =
            input.primaryInchargeId !== undefined
              ? input.primaryInchargeId
              : section.primaryInchargeId;
          const nextCo =
            input.coInchargeId !== undefined ? input.coInchargeId : section.coInchargeId;

          const updated = await tx.section.update({
            where: { id: sectionId },
            data: {
              primaryInchargeId: nextPrimary,
              coInchargeId: nextCo,
            },
          });

          const action =
            nextPrimary === null && (section.primaryInchargeId !== null || section.coInchargeId !== null)
              ? 'section.incharge_removed'
              : section.primaryInchargeId !== null && nextPrimary !== section.primaryInchargeId
                ? 'section.incharge_replaced'
                : 'section.incharge_assigned';

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'section',
            entityId: sectionId,
            scopeDepartmentId: section.departmentId,
            action,
            oldJson: {
              primaryInchargeId: section.primaryInchargeId,
              coInchargeId: section.coInchargeId,
            },
            newJson: {
              primaryInchargeId: updated.primaryInchargeId,
              coInchargeId: updated.coInchargeId,
            },
            reason: input.reason,
            correlationId,
          });

          return updated;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async upsertSubgroupConfig(
    auth: AuthContext,
    sectionId: string,
    input: SubgroupConfigInput,
    correlationId: string,
  ) {
    assertNonExamCaller(auth.activeRole);
    const section = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      (tx) => tx.section.findUnique({ where: { id: sectionId } }),
    );
    if (!section) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Section not found.' });
    }

    const mode = await this.delegateAccess.assertCanActOnDepartment({
      auth,
      departmentId: section.departmentId,
      m1Capability: 'ORG_SECTION_WRITE',
      delegateCapability: 'manage_sections',
      allowAssignedSectionInchargeId: section.id,
      correlationId,
    });

    const domainCheck = validateSubgroupConfig(input);
    if (!domainCheck.valid) {
      throw new UnprocessableEntityException({
        code: 'INVALID_SUBGROUP_CONFIG',
        message: domainCheck.reason,
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          if (mode === 'DELEGATE') {
            const ok = await this.delegateAccess.lockActiveDelegateInTx(
              tx,
              auth,
              section.departmentId,
              'manage_sections',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const data =
            input.mode === 'ROLL_RANGE'
              ? {
                  mode: 'ROLL_RANGE',
                  batchAStart: input.batchAStart.trim(),
                  batchAEnd: input.batchAEnd.trim(),
                  batchBStart: input.batchBStart.trim(),
                  batchBEnd: input.batchBEnd.trim(),
                  importColumnName: null,
                  batchAValue: null,
                  batchBValue: null,
                  updatedById: auth.userId,
                }
              : {
                  mode: 'IMPORT_COLUMN',
                  batchAStart: null,
                  batchAEnd: null,
                  batchBStart: null,
                  batchBEnd: null,
                  importColumnName: input.importColumnName.trim(),
                  batchAValue: input.batchAValue.trim(),
                  batchBValue: input.batchBValue.trim(),
                  updatedById: auth.userId,
                };

          const saved = await tx.sectionSubgroupConfig.upsert({
            where: { sectionId },
            create: { sectionId, ...data },
            update: data,
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'section_subgroup_config',
            entityId: sectionId,
            scopeDepartmentId: section.departmentId,
            action: 'section.subgroups_updated',
            newJson: data,
            correlationId,
          });

          return saved;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async listSubjects(auth: AuthContext, departmentId?: string) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.subject.findMany({
        where: departmentId ? { departmentId } : undefined,
        orderBy: { code: 'asc' },
      }),
    );
  }

  async createSubject(
    auth: AuthContext,
    input: {
      departmentId: string;
      programmeId?: string | null;
      code: string;
      name: string;
      subjectType: 'THEORY' | 'LAB' | 'ELECTIVE' | 'OTHER';
    },
    correlationId: string,
  ) {
    const mode = await this.delegateAccess.assertCanActOnDepartment({
      auth,
      departmentId: input.departmentId,
      m1Capability: 'ORG_SECTION_WRITE',
      delegateCapability: 'manage_subjects_and_offerings',
      correlationId,
    });

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          if (mode === 'DELEGATE') {
            const ok = await this.delegateAccess.lockActiveDelegateInTx(
              tx,
              auth,
              input.departmentId,
              'manage_subjects_and_offerings',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const created = await tx.subject.create({
            data: {
              departmentId: input.departmentId,
              programmeId: input.programmeId ?? null,
              code: input.code.trim(),
              name: input.name.trim(),
              subjectType: input.subjectType,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'subject',
            entityId: created.id,
            scopeDepartmentId: input.departmentId,
            action: 'subject.created',
            newJson: { code: created.code, name: created.name, subjectType: created.subjectType },
            correlationId,
          });

          return created;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async listOfferings(auth: AuthContext, sectionId?: string) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.subjectOffering.findMany({
        where: sectionId ? { sectionId } : undefined,
        include: { subject: true, allocations: true },
      }),
    );
  }

  async createOffering(
    auth: AuthContext,
    input: { sectionId: string; subjectId: string; subgroupCode: 'ALL' | 'BATCH_A' | 'BATCH_B' },
    correlationId: string,
  ) {
    assertNonExamCaller(auth.activeRole);
    const section = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      (tx) => tx.section.findUnique({ where: { id: input.sectionId } }),
    );
    if (!section) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Section not found.' });
    }

    const mode = await this.delegateAccess.assertCanActOnDepartment({
      auth,
      departmentId: section.departmentId,
      m1Capability: 'ORG_SECTION_WRITE',
      delegateCapability: 'manage_subjects_and_offerings',
      allowAssignedSectionInchargeId: section.id,
      correlationId,
    });

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          if (mode === 'DELEGATE') {
            const ok = await this.delegateAccess.lockActiveDelegateInTx(
              tx,
              auth,
              section.departmentId,
              'manage_subjects_and_offerings',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const created = await tx.subjectOffering.create({
            data: {
              sectionId: input.sectionId,
              subjectId: input.subjectId,
              subgroupCode: input.subgroupCode,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'subject_offering',
            entityId: created.id,
            scopeDepartmentId: section.departmentId,
            action: 'offering.created',
            newJson: {
              sectionId: created.sectionId,
              subjectId: created.subjectId,
              subgroupCode: created.subgroupCode,
            },
            correlationId,
          });

          return created;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async createAllocation(
    auth: AuthContext,
    input: {
      subjectOfferingId: string;
      facultyUserId: string;
      isPrimary: boolean;
      validFrom: string;
      validTo: string;
    },
    correlationId: string,
  ) {
    assertNonExamCaller(auth.activeRole);
    const offering = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      (tx) =>
        tx.subjectOffering.findUnique({
          where: { id: input.subjectOfferingId },
          include: { section: true },
        }),
    );
    if (!offering) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Subject offering not found.' });
    }

    const mode = await this.delegateAccess.assertCanActOnDepartment({
      auth,
      departmentId: offering.section.departmentId,
      m1Capability: 'ORG_SECTION_WRITE',
      delegateCapability: 'manage_allocations',
      allowAssignedSectionInchargeId: offering.sectionId,
      correlationId,
    });

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          if (mode === 'DELEGATE') {
            const ok = await this.delegateAccess.lockActiveDelegateInTx(
              tx,
              auth,
              offering.section.departmentId,
              'manage_allocations',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const created = await tx.facultyAllocation.create({
            data: {
              subjectOfferingId: input.subjectOfferingId,
              facultyUserId: input.facultyUserId,
              isPrimary: input.isPrimary,
              validFrom: new Date(`${input.validFrom}T00:00:00.000Z`),
              validTo: new Date(`${input.validTo}T00:00:00.000Z`),
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'faculty_allocation',
            entityId: created.id,
            scopeDepartmentId: offering.section.departmentId,
            action: 'faculty_allocation.created',
            newJson: {
              subjectOfferingId: created.subjectOfferingId,
              facultyUserId: created.facultyUserId,
              isPrimary: created.isPrimary,
              validFrom: input.validFrom,
              validTo: input.validTo,
            },
            correlationId,
          });

          return created;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async listHolidays(auth: AuthContext) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, (tx) =>
      tx.holiday.findMany({ orderBy: { startDate: 'asc' } }),
    );
  }

  async createHoliday(
    auth: AuthContext,
    input: {
      scopeType: 'INSTITUTION' | 'DEPARTMENT';
      departmentId?: string | null;
      title: string;
      reason: string;
      startDate: string;
      endDate: string;
    },
    correlationId: string,
  ) {
    assertNonExamCaller(auth.activeRole);
    let delegateMode: 'DIRECT' | 'DELEGATE' = 'DIRECT';

    if (input.scopeType === 'INSTITUTION') {
      if (auth.activeRole !== 'MAIN_ADMIN') {
        if (auth.activeRole === 'FACULTY' || auth.activeRole === 'INCHARGE') {
          await this.delegateAccess.commitCapabilityDeniedAudit(
            auth,
            auth.assignments.find((a) => a.scopeType === 'DEPARTMENT')?.scopeId ?? null,
            'manage_holidays',
            'INSTITUTION_HOLIDAY_FORBIDDEN',
            correlationId,
          );
        }
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: 'Only MAIN_ADMIN may create institution-wide holidays.',
        });
      }
    } else {
      if (!input.departmentId) {
        throw new UnprocessableEntityException({
          code: 'VALIDATION_ERROR',
          message: 'departmentId is required for DEPARTMENT holidays.',
        });
      }
      delegateMode = await this.delegateAccess.assertCanActOnDepartment({
        auth,
        departmentId: input.departmentId,
        m1Capability: 'ORG_TERM_WRITE',
        delegateCapability: 'manage_holidays',
        correlationId,
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          if (delegateMode === 'DELEGATE' && input.departmentId) {
            const ok = await this.delegateAccess.lockActiveDelegateInTx(
              tx,
              auth,
              input.departmentId,
              'manage_holidays',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const created = await tx.holiday.create({
            data: {
              scopeType: input.scopeType,
              departmentId: input.scopeType === 'DEPARTMENT' ? input.departmentId! : null,
              title: input.title.trim(),
              reason: input.reason.trim(),
              startDate: new Date(`${input.startDate}T00:00:00.000Z`),
              endDate: new Date(`${input.endDate}T00:00:00.000Z`),
              createdById: auth.userId,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'holiday',
            entityId: created.id,
            scopeDepartmentId: created.departmentId,
            action: 'holiday.created',
            newJson: {
              scopeType: created.scopeType,
              title: created.title,
              startDate: input.startDate,
              endDate: input.endDate,
            },
            reason: input.reason,
            correlationId,
          });

          return created;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }
}

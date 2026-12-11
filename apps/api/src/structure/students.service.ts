import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { getUtcDateString, normalizeIdentifierPreserveLeadingZeros } from '@attendpro/domain';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DelegateAccessService } from './delegate-access.service.js';
import { assertNonExamCaller, rethrowPgStructureError } from './structure-utils.js';

@Injectable()
export class StudentsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly delegateAccess: DelegateAccessService,
  ) {}

  async createStudent(
    auth: AuthContext,
    input: {
      admissionNo: string;
      fullName: string;
      email?: string | null;
      phone?: string | null;
      status: 'ACTIVE' | 'INACTIVE' | 'GRADUATED' | 'WITHDRAWN';
      sectionId: string;
      rollNoInSection: string;
      effectiveFrom: string;
      parentName?: string | null;
      parentPhone?: string | null;
    },
    correlationId: string,
  ) {
    assertNonExamCaller(auth.activeRole);

    // Resolve target section's departmentId cleanly under caller's RLS scope (or pre-check delegate expiry)
    const section = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      (tx) => tx.section.findUnique({ where: { id: input.sectionId } }),
    );

    if (!section) {
      throw new ForbiddenException({
        code: 'SECTION_OUT_OF_SCOPE_OR_MISSING',
        message: 'Target section is unavailable or outside your scope.',
      });
    }

    const mode = await this.delegateAccess.assertCanActOnDepartment({
      auth,
      departmentId: section.departmentId,
      m1Capability: 'ORG_SECTION_WRITE',
      delegateCapability: 'manage_student_profile',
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
              'manage_student_profile',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const rows = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT public.app_create_student_with_initial_enrolment(
              ${normalizeIdentifierPreserveLeadingZeros(input.admissionNo)}::text,
              ${input.fullName.trim()}::text,
              ${input.email ? input.email.trim() : null}::text,
              ${input.phone ? input.phone.trim() : null}::text,
              ${input.status}::text,
              ${input.sectionId}::uuid,
              ${normalizeIdentifierPreserveLeadingZeros(input.rollNoInSection)}::text,
              ${input.effectiveFrom}::date,
              ${input.parentName !== undefined ? (input.parentName ? input.parentName.trim() : null) : null}::text,
              ${input.parentPhone !== undefined ? (input.parentPhone ? input.parentPhone.trim() : null) : null}::text
            ) AS id
          `;
          const studentId = rows[0]!.id;

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'student',
            entityId: studentId,
            scopeDepartmentId: section.departmentId,
            action: 'student.created',
            newJson: {
              admissionNo: normalizeIdentifierPreserveLeadingZeros(input.admissionNo),
              sectionId: input.sectionId,
              rollNoInSection: normalizeIdentifierPreserveLeadingZeros(input.rollNoInSection),
            },
            correlationId,
          });

          const created = await tx.student.findUniqueOrThrow({
            where: { id: studentId },
            include: { enrolments: { orderBy: { effectiveFrom: 'desc' } } },
          });
          return created;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async getStudentById(auth: AuthContext, studentId: string, correlationId: string) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const student = await tx.student.findUnique({
        where: { id: studentId },
        include: {
          enrolments: { orderBy: { effectiveFrom: 'desc' } },
        },
      });
      if (!student) {
        // Identical 404 for nonexistent and out-of-scope; zero profile_viewed audit
        throw new NotFoundException({
          code: 'STUDENT_NOT_FOUND',
          message: 'Student record not found.',
        });
      }

      const canReadParent =
        auth.activeRole === 'MAIN_ADMIN' ||
        auth.activeRole === 'HOD' ||
        auth.activeRole === 'INCHARGE';
      let parentContact: { parentName: string | null; parentPhone: string | null } | null = null;

      if (canReadParent) {
        const pc = await tx.studentParentContact.findUnique({
          where: { studentId },
          select: { parentName: true, parentPhone: true },
        });
        if (pc) {
          parentContact = pc;
        }
      }

      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'student',
        entityId: studentId,
        action: 'student.profile_viewed',
        newJson: { studentId },
        correlationId,
      });

      return canReadParent ? { ...student, parentContact } : student;
    });
  }

  async getStudentEnrolments(auth: AuthContext, studentId: string, correlationId: string) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      // Must pass #22 current student visibility FIRST so closed historical enrolments never leak profile details
      const student = await tx.student.findUnique({
        where: { id: studentId },
        select: { id: true },
      });
      if (!student) {
        throw new NotFoundException({
          code: 'STUDENT_NOT_FOUND',
          message: 'Student record not found.',
        });
      }

      const enrolments = await tx.studentEnrolment.findMany({
        where: { studentId },
        orderBy: { effectiveFrom: 'desc' },
      });

      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'student',
        entityId: studentId,
        action: 'student.history_viewed',
        newJson: { studentId },
        correlationId,
      });

      return enrolments;
    });
  }

  async listSectionStudents(auth: AuthContext, sectionId: string) {
    assertNonExamCaller(auth.activeRole);
    const utcToday = new Date(`${getUtcDateString()}T00:00:00.000Z`);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const enrolments = await tx.studentEnrolment.findMany({
        where: {
          sectionId,
          effectiveFrom: { lte: utcToday },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: utcToday } }],
        },
        include: {
          student: {
            select: {
              id: true,
              admissionNo: true,
              fullName: true,
              email: true,
              phone: true,
              status: true,
            },
          },
        },
        orderBy: { rollNoInSection: 'asc' },
      });
      // Bulk roster intentionally omits parentContact and emits zero per-student read audit events (Q-14)
      return enrolments;
    });
  }

  /**
   * Own-section historical enrolment metadata ONLY (never joins `students` profile PII or `student_parent_contacts`).
   */
  async listSectionEnrolments(auth: AuthContext, sectionId: string, includeClosed: boolean) {
    assertNonExamCaller(auth.activeRole);
    const utcToday = new Date(`${getUtcDateString()}T00:00:00.000Z`);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) =>
      tx.studentEnrolment.findMany({
        where: {
          sectionId,
          ...(includeClosed
            ? {}
            : {
                effectiveFrom: { lte: utcToday },
                OR: [{ effectiveTo: null }, { effectiveTo: { gt: utcToday } }],
              }),
        },
        select: {
          id: true,
          studentId: true,
          sectionId: true,
          rollNoInSection: true,
          effectiveFrom: true,
          effectiveTo: true,
          transferReason: true,
        },
        orderBy: [{ effectiveFrom: 'desc' }, { rollNoInSection: 'asc' }],
      }),
    );
  }

  async updateStudentProfile(
    auth: AuthContext,
    studentId: string,
    input: {
      fullName?: string;
      email?: string | null;
      phone?: string | null;
      status?: 'ACTIVE' | 'INACTIVE' | 'GRADUATED' | 'WITHDRAWN';
      rollNoInSection?: string;
      reason?: string;
    },
    correlationId: string,
  ) {
    assertNonExamCaller(auth.activeRole);
    const utcToday = new Date(`${getUtcDateString()}T00:00:00.000Z`);

    const visible = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      async (tx) =>
        tx.student.findUnique({
          where: { id: studentId },
          include: {
            enrolments: {
              where: {
                effectiveFrom: { lte: utcToday },
                OR: [{ effectiveTo: null }, { effectiveTo: { gt: utcToday } }],
              },
              include: { section: true },
            },
          },
        }),
    );

    if (!visible) {
      throw new NotFoundException({
        code: 'STUDENT_NOT_FOUND',
        message: 'Student record not found.',
      });
    }

    const activeEnrol = visible.enrolments[0];
    if (auth.activeRole === 'STUDENT') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Students cannot edit their official student record.',
      });
    }

    let delegateMode: 'DIRECT' | 'DELEGATE' = 'DIRECT';
    if (auth.activeRole !== 'MAIN_ADMIN') {
      if (!activeEnrol) {
        throw new NotFoundException({
          code: 'STUDENT_NOT_FOUND',
          message: 'Student has no active enrolment in scope.',
        });
      }
      delegateMode = await this.delegateAccess.assertCanActOnDepartment({
        auth,
        departmentId: activeEnrol.section.departmentId,
        m1Capability: 'ORG_SECTION_WRITE',
        delegateCapability: 'manage_student_profile',
        allowAssignedSectionInchargeId: activeEnrol.sectionId,
        correlationId,
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          if (delegateMode === 'DELEGATE' && activeEnrol) {
            const ok = await this.delegateAccess.lockActiveDelegateInTx(
              tx,
              auth,
              activeEnrol.section.departmentId,
              'manage_student_profile',
            );
            if (!ok) {
              throw new ForbiddenException({
                code: 'DELEGATE_CAPABILITY_DENIED',
                message: 'Delegate authorization is no longer active.',
              });
            }
          }

          const hasProfilePatch =
            input.fullName !== undefined ||
            input.email !== undefined ||
            input.phone !== undefined ||
            input.status !== undefined;

          const updatedStudent = hasProfilePatch
            ? await tx.student.update({
                where: { id: studentId },
                data: {
                  ...(input.fullName !== undefined ? { fullName: input.fullName.trim() } : {}),
                  ...(input.email !== undefined
                    ? { email: input.email ? input.email.trim() : null }
                    : {}),
                  ...(input.phone !== undefined
                    ? { phone: input.phone ? input.phone.trim() : null }
                    : {}),
                  ...(input.status !== undefined ? { status: input.status } : {}),
                },
              })
            : visible;

          if (input.rollNoInSection !== undefined && activeEnrol) {
            await tx.studentEnrolment.update({
              where: { id: activeEnrol.id },
              data: {
                rollNoInSection: normalizeIdentifierPreserveLeadingZeros(input.rollNoInSection),
              },
            });
          }

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'student',
            entityId: studentId,
            scopeDepartmentId: activeEnrol?.section.departmentId ?? null,
            action: 'student.profile_updated',
            newJson: {
              updatedFields: Object.keys(input).filter((k) => k !== 'reason'),
            },
            reason: input.reason ?? null,
            correlationId,
          });

          return updatedStudent;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async updateParentContact(
    auth: AuthContext,
    studentId: string,
    input: { parentName?: string | null; parentPhone?: string | null; reason?: string },
    correlationId: string,
  ) {
    assertNonExamCaller(auth.activeRole);
    if (
      auth.activeRole !== 'MAIN_ADMIN' &&
      auth.activeRole !== 'HOD' &&
      auth.activeRole !== 'INCHARGE'
    ) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN, current HOD, or assigned section INCHARGE may manage parent contacts.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const allowedRows = await tx.$queryRaw<Array<{ ok: boolean }>>`
            SELECT public.app_caller_can_access_student_parent_contact(${studentId}::uuid) AS ok
          `;
          if (allowedRows[0]?.ok !== true) {
            throw new NotFoundException({
              code: 'STUDENT_NOT_FOUND',
              message: 'Student not in current parent-contact scope.',
            });
          }

          const saved = await tx.studentParentContact.upsert({
            where: { studentId },
            create: {
              studentId,
              parentName: input.parentName ? input.parentName.trim() : null,
              parentPhone: input.parentPhone ? input.parentPhone.trim() : null,
              updatedById: auth.userId,
            },
            update: {
              ...(input.parentName !== undefined
                ? { parentName: input.parentName ? input.parentName.trim() : null }
                : {}),
              ...(input.parentPhone !== undefined
                ? { parentPhone: input.parentPhone ? input.parentPhone.trim() : null }
                : {}),
              updatedById: auth.userId,
            },
          });

          const updatedFields: string[] = [];
          if (input.parentName !== undefined) updatedFields.push('parentName');
          if (input.parentPhone !== undefined) updatedFields.push('parentPhone');

          // CRITICAL Confidentiality Boundary: log ONLY studentId & updatedFields (never PII values!)
          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'student_parent_contact',
            entityId: studentId,
            action: 'student.parent_contact_updated',
            newJson: { studentId, updatedFields },
            reason: input.reason ?? null,
            correlationId,
          });

          return saved;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async linkStudentUser(
    auth: AuthContext,
    studentId: string,
    input: { userId: string | null; reason: string },
    correlationId: string,
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN may link or unlink student user accounts.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const existing = await tx.student.findUnique({ where: { id: studentId } });
          if (!existing) {
            throw new NotFoundException({ code: 'NOT_FOUND', message: 'Student not found.' });
          }

          if (input.userId !== null) {
            const targetUser = await tx.user.findUnique({ where: { id: input.userId } });
            if (!targetUser) {
              throw new UnprocessableEntityException({
                code: 'USER_NOT_FOUND',
                message: 'Target login user account not found.',
              });
            }
          }

          const updated = await tx.student.update({
            where: { id: studentId },
            data: { userId: input.userId },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'student',
            entityId: studentId,
            action: input.userId === null ? 'student.user_unlinked' : 'student.user_linked',
            oldJson: { userId: existing.userId },
            newJson: { userId: updated.userId },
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

  /**
   * Single-transaction student section transfer following exact deadlock-free lock order:
   * 1) `students FOR UPDATE`
   * 2) idempotency key lookup
   * 3) open `student_enrolments FOR UPDATE`
   * 4) target `sections FOR SHARE`
   * 5) close current + insert new + `student.transferred` audit atomically
   */
  async transferStudent(
    auth: AuthContext,
    studentId: string,
    input: {
      targetSectionId: string;
      rollNoInSection: string;
      effectiveFrom: string;
      reason: string;
      idempotencyKey?: string;
    },
    correlationId: string,
  ) {
    assertNonExamCaller(auth.activeRole);
    const normalizedRoll = normalizeIdentifierPreserveLeadingZeros(input.rollNoInSection);

    // Run within caller's withRls TX
    try {
      const outcome = await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const studentRows = await tx.$queryRaw<
            Array<{ id: string; user_id: string | null }>
          >`
            SELECT id, user_id FROM public.students WHERE id = ${studentId}::uuid FOR UPDATE
          `;
          const studentRow = studentRows[0];
          if (!studentRow) {
            throw new NotFoundException({
              code: 'STUDENT_NOT_FOUND',
              message: 'Student record not found.',
            });
          }

          if (input.idempotencyKey) {
            const replay = await tx.studentEnrolment.findFirst({
              where: {
                studentId,
                transferIdempotencyKey: input.idempotencyKey,
              },
            });
            if (replay) {
              const sameTarget =
                replay.sectionId === input.targetSectionId &&
                replay.effectiveFrom.toISOString().slice(0, 10) === input.effectiveFrom &&
                replay.rollNoInSection === normalizedRoll;
              if (!sameTarget) {
                throw new ConflictException({
                  code: 'IDEMPOTENCY_KEY_CONFLICT',
                  message: 'Idempotency key already used for a different transfer payload.',
                });
              }
              return { idempotentReplay: true, enrolment: replay };
            }
          }

          const openRows = await tx.$queryRaw<
            Array<{
              id: string;
              section_id: string;
              effective_from: Date;
            }>
          >`
            SELECT id, section_id, effective_from
            FROM public.student_enrolments
            WHERE student_id = ${studentId}::uuid
              AND effective_to IS NULL
            FOR UPDATE
          `;
          const openEnrolment = openRows[0];
          if (!openEnrolment) {
            throw new ConflictException({
              code: 'NO_ACTIVE_ENROLMENT',
              message: 'Student has no open enrolment to transfer from.',
            });
          }

          const openFromYmd = openEnrolment.effective_from.toISOString().slice(0, 10);
          if (input.effectiveFrom <= openFromYmd) {
            throw new UnprocessableEntityException({
              code: 'INVALID_TRANSFER_DATE',
              message: `Transfer effectiveFrom (${input.effectiveFrom}) must be strictly after current enrolment start (${openFromYmd}).`,
            });
          }

          const sourceSecs = await tx.$queryRaw<Array<{ id: string; department_id: string }>>`
            SELECT id, department_id FROM public.sections WHERE id = ${openEnrolment.section_id}::uuid
          `;
          const sourceSec = sourceSecs[0];
          const targetDeptRows = await tx.$queryRaw<Array<{ department_id: string | null }>>`
            SELECT public.app_section_department_id(${input.targetSectionId}::uuid) AS department_id
          `;
          const targetDeptId = targetDeptRows[0]?.department_id ?? null;

          if (!sourceSec || !targetDeptId) {
            throw new UnprocessableEntityException({
              code: 'INVALID_TARGET_SECTION',
              message: 'Target section is missing, archived, or outside your scope.',
            });
          }

          const isCrossDept = sourceSec.department_id !== targetDeptId;
          if (isCrossDept && auth.activeRole !== 'MAIN_ADMIN') {
            return {
              crossDeptDenied: true as const,
              sourceDepartmentId: sourceSec.department_id,
            };
          }

          const targetSecs = await tx.$queryRaw<Array<{ id: string; department_id: string }>>`
            SELECT id, department_id FROM public.sections WHERE id = ${input.targetSectionId}::uuid AND archived_at IS NULL FOR SHARE
          `;
          const targetSec = targetSecs[0];
          if (!targetSec) {
            throw new UnprocessableEntityException({
              code: 'INVALID_TARGET_SECTION',
              message: 'Target section is missing, archived, or outside your scope.',
            });
          }

          if (auth.activeRole !== 'MAIN_ADMIN') {
            if (auth.activeRole === 'HOD') {
              const inDept = auth.assignments.some(
                (a) =>
                  a.role === 'HOD' &&
                  a.scopeType === 'DEPARTMENT' &&
                  a.scopeId === sourceSec.department_id,
              );
              if (!inDept) {
                throw new ForbiddenException({
                  code: 'SCOPE_MISMATCH',
                  message: 'HOD cannot transfer students outside their department.',
                });
              }
            } else {
              const okDel = await this.delegateAccess.lockActiveDelegateInTx(
                tx,
                auth,
                sourceSec.department_id,
                'transfer_student',
              );
              if (!okDel) {
                return {
                  delegateDenied: true as const,
                  sourceDepartmentId: sourceSec.department_id,
                };
              }
            }
          }

          await tx.studentEnrolment.update({
            where: { id: openEnrolment.id },
            data: { effectiveTo: new Date(`${input.effectiveFrom}T00:00:00.000Z`) },
          });

          const created = await tx.studentEnrolment.create({
            data: {
              studentId,
              studentUserId: studentRow.user_id,
              sectionId: input.targetSectionId,
              rollNoInSection: normalizedRoll,
              effectiveFrom: new Date(`${input.effectiveFrom}T00:00:00.000Z`),
              transferReason: input.reason,
              transferIdempotencyKey: input.idempotencyKey ?? null,
              createdById: auth.userId,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'student_enrolment',
            entityId: created.id,
            scopeDepartmentId: targetSec.department_id,
            action: 'student.transferred',
            oldJson: {
              fromSectionId: openEnrolment.section_id,
              effectiveTo: input.effectiveFrom,
            },
            newJson: {
              toSectionId: input.targetSectionId,
              rollNoInSection: normalizedRoll,
              effectiveFrom: input.effectiveFrom,
            },
            reason: input.reason,
            correlationId,
          });

          return { idempotentReplay: false, enrolment: created };
        },
      );

      if ('crossDeptDenied' in outcome && outcome.crossDeptDenied) {
        if (auth.activeRole === 'FACULTY' || auth.activeRole === 'INCHARGE') {
          await this.delegateAccess.commitCapabilityDeniedAudit(
            auth,
            outcome.sourceDepartmentId,
            'transfer_student',
            'CROSS_DEPARTMENT_TRANSFER_FORBIDDEN',
            correlationId,
          );
        }
        throw new ForbiddenException({
          code: 'CROSS_DEPARTMENT_TRANSFER_FORBIDDEN',
          message: 'Cross-department student transfers are restricted to MAIN_ADMIN.',
        });
      }

      if ('delegateDenied' in outcome && outcome.delegateDenied) {
        await this.delegateAccess.commitCapabilityDeniedAudit(
          auth,
          outcome.sourceDepartmentId,
          'transfer_student',
          'TRANSFER_CAPABILITY_REQUIRED',
          correlationId,
        );
        throw new ForbiddenException({
          code: 'DELEGATE_CAPABILITY_DENIED',
          message: 'Active transfer_student delegate capability is required.',
        });
      }

      return outcome;
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }
}

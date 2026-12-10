import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  DELEGATE_CAPABILITY_TO_M1_PERMISSIONS,
  PERMISSION_MATRIX,
  isDelegateGrantDurationValid,
  type DelegateCapability,
} from '@attendpro/domain';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DelegateAccessService } from './delegate-access.service.js';
import { assertNonExamCaller, rethrowPgStructureError } from './structure-utils.js';

@Injectable()
export class DepartmentsService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
    private readonly delegateAccess: DelegateAccessService,
  ) {}

  async listDepartments(auth: AuthContext) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      return tx.department.findMany({
        orderBy: { code: 'asc' },
        include: {
          hodPointer: true,
        },
      });
    });
  }

  async createDepartment(
    auth: AuthContext,
    input: { code: string; name: string },
    correlationId: string,
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN may create departments.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const created = await tx.department.create({
            data: {
              code: input.code.trim(),
              name: input.name.trim(),
              createdById: auth.userId,
            },
          });

          await tx.departmentHodPointer.create({
            data: {
              departmentId: created.id,
              status: 'VACANT',
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'department',
            entityId: created.id,
            scopeDepartmentId: created.id,
            action: 'department.created',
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

  async updateDepartment(
    auth: AuthContext,
    departmentId: string,
    input: { code?: string; name?: string; archive?: boolean; reason?: string },
    correlationId: string,
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN may update or archive departments.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const existing = await tx.department.findUnique({ where: { id: departmentId } });
          if (!existing) {
            throw new NotFoundException({ code: 'NOT_FOUND', message: 'Department not found.' });
          }

          const updated = await tx.department.update({
            where: { id: departmentId },
            data: {
              ...(input.code !== undefined ? { code: input.code.trim() } : {}),
              ...(input.name !== undefined ? { name: input.name.trim() } : {}),
              ...(input.archive !== undefined
                ? { archivedAt: input.archive ? new Date() : null }
                : {}),
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'department',
            entityId: departmentId,
            scopeDepartmentId: departmentId,
            action: input.archive ? 'department.archived' : 'department.updated',
            oldJson: { code: existing.code, name: existing.name, archivedAt: existing.archivedAt },
            newJson: { code: updated.code, name: updated.name, archivedAt: updated.archivedAt },
            reason: input.reason ?? null,
            correlationId,
          });

          return updated;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async assignOrReplaceHod(
    auth: AuthContext,
    departmentId: string,
    input: { userId: string; reason: string; validTo?: string | null },
    correlationId: string,
    mode: 'ASSIGN' | 'REPLACE',
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN may appoint or replace HODs.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const lockedDept = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM public.departments WHERE id = ${departmentId}::uuid FOR UPDATE
          `;
          if (lockedDept.length === 0) {
            throw new NotFoundException({ code: 'NOT_FOUND', message: 'Department not found.' });
          }

          const ptr = await tx.departmentHodPointer.findUnique({
            where: { departmentId },
          });
          if (!ptr) {
            throw new NotFoundException({ code: 'NOT_FOUND', message: 'HOD pointer missing.' });
          }

          if (mode === 'ASSIGN' && ptr.status === 'ACTIVE') {
            throw new ConflictException({
              code: 'HOD_ALREADY_ASSIGNED',
              message: 'Department already has an active HOD. Use replace endpoint instead.',
            });
          }

          const targetUser = await tx.user.findUnique({
            where: { id: input.userId },
            select: { id: true, status: true },
          });
          if (!targetUser || targetUser.status !== 'ACTIVE') {
            throw new UnprocessableEntityException({
              code: 'TARGET_USER_INACTIVE',
              message: 'Target HOD user must exist with ACTIVE status.',
            });
          }

          const now = new Date();
          const utcToday = now.toISOString().slice(0, 10);
          const validToDt = input.validTo ? new Date(`${input.validTo}T23:59:59.000Z`) : null;

          // If replacing, revoke old M1 HOD assignment on this department cleanly via MAIN_ADMIN policy
          if (ptr.status === 'ACTIVE' && ptr.roleAssignmentId) {
            await tx.roleAssignment.update({
              where: { id: ptr.roleAssignmentId },
              data: {
                revokedAt: now,
                revokedById: auth.userId,
                revokeReason: input.reason,
              },
            });

            await tx.departmentHodHistory.create({
              data: {
                departmentId,
                userId: ptr.userId!,
                roleAssignmentId: ptr.roleAssignmentId,
                eventType: 'REPLACED',
                effectiveFrom: ptr.validFrom!,
                effectiveTo: new Date(`${utcToday}T00:00:00.000Z`),
                reason: input.reason,
                actorId: auth.userId,
              },
            });
          }

          let raId: string | null = (
            await tx.roleAssignment.findFirst({
              where: {
                userId: input.userId,
                role: 'HOD',
                scopeType: 'DEPARTMENT',
                scopeId: departmentId,
                revokedAt: null,
              },
              select: { id: true },
            })
          )?.id ?? null;

          if (!raId) {
            const insertedRa = await tx.$queryRaw<Array<{ id: string }>>`
              INSERT INTO public.role_assignments (
                user_id, role, scope_type, scope_id, valid_to, reason, granted_by_id
              ) VALUES (
                ${input.userId}::uuid,
                'HOD'::public."Role",
                'DEPARTMENT'::public."ScopeType",
                ${departmentId}::uuid,
                ${validToDt}::timestamptz,
                ${input.reason},
                ${auth.userId}::uuid
              )
              RETURNING id
            `;
            raId = insertedRa[0]!.id;
          }

          const updatedRows = await tx.$queryRaw<
            Array<{
              department_id: string;
              status: string;
              user_id: string;
              role_assignment_id: string;
              assigned_at: Date;
              valid_from_ymd: string;
              valid_to_ymd: string | null;
              updated_at: Date;
            }>
          >`
            UPDATE public.department_hod_pointers AS dhp
            SET status = 'ACTIVE',
                user_id = ${input.userId}::uuid,
                role_assignment_id = ${raId}::uuid,
                assigned_at = ra.valid_from,
                valid_from = (pg_catalog.timezone('UTC', ra.valid_from))::date,
                valid_to = CASE
                  WHEN ra.valid_to IS NULL THEN NULL
                  ELSE (pg_catalog.timezone('UTC', ra.valid_to))::date
                END,
                updated_at = pg_catalog.now()
            FROM public.role_assignments AS ra
            WHERE dhp.department_id = ${departmentId}::uuid
              AND ra.id = ${raId}::uuid
            RETURNING
              dhp.department_id,
              dhp.status,
              dhp.user_id,
              dhp.role_assignment_id,
              dhp.assigned_at,
              dhp.valid_from::text AS valid_from_ymd,
              dhp.valid_to::text AS valid_to_ymd,
              dhp.updated_at
          `;
          const ptrRow = updatedRows[0]!;

          await tx.$executeRaw`
            INSERT INTO public.department_hod_histories (
              department_id, user_id, role_assignment_id, event_type, effective_from, effective_to, reason, actor_id
            ) VALUES (
              ${departmentId}::uuid,
              ${input.userId}::uuid,
              ${raId}::uuid,
              'ASSIGNED',
              ${ptrRow.valid_from_ymd}::date,
              ${ptrRow.valid_to_ymd}::date,
              ${input.reason},
              ${auth.userId}::uuid
            )
          `;

          const updatedPtr = {
            departmentId: ptrRow.department_id,
            status: ptrRow.status,
            userId: ptrRow.user_id,
            roleAssignmentId: ptrRow.role_assignment_id,
            assignedAt: ptrRow.assigned_at,
            validFrom: ptrRow.valid_from_ymd,
            validTo: ptrRow.valid_to_ymd,
            updatedAt: ptrRow.updated_at,
          };

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'department_hod_pointer',
            entityId: departmentId,
            scopeDepartmentId: departmentId,
            action: mode === 'ASSIGN' ? 'hod.assigned' : 'hod.replaced',
            newJson: { userId: input.userId, roleAssignmentId: raId },
            reason: input.reason,
            correlationId,
          });

          return updatedPtr;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async revokeHod(
    auth: AuthContext,
    departmentId: string,
    reason: string,
    correlationId: string,
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN may revoke an HOD.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          await tx.$executeRaw`SELECT id FROM public.departments WHERE id = ${departmentId}::uuid FOR UPDATE`;
          const ptr = await tx.departmentHodPointer.findUnique({ where: { departmentId } });
          if (!ptr || ptr.status === 'VACANT' || !ptr.roleAssignmentId) {
            throw new ConflictException({
              code: 'HOD_ALREADY_VACANT',
              message: 'Department HOD is already vacant.',
            });
          }

          const now = new Date();
          const utcTodayDate = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);

          await tx.roleAssignment.update({
            where: { id: ptr.roleAssignmentId },
            data: {
              revokedAt: now,
              revokedById: auth.userId,
              revokeReason: reason,
            },
          });

          const prevUserId = ptr.userId!;
          const prevRaId = ptr.roleAssignmentId;

          const updatedPtr = await tx.departmentHodPointer.update({
            where: { departmentId },
            data: {
              status: 'VACANT',
              userId: null,
              roleAssignmentId: null,
              assignedAt: null,
              validFrom: null,
              validTo: null,
            },
          });

          await tx.departmentHodHistory.create({
            data: {
              departmentId,
              userId: prevUserId,
              roleAssignmentId: prevRaId,
              eventType: 'REVOKED',
              effectiveFrom: ptr.validFrom!,
              effectiveTo: utcTodayDate,
              reason,
              actorId: auth.userId,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'department_hod_pointer',
            entityId: departmentId,
            scopeDepartmentId: departmentId,
            action: 'hod.revoked',
            oldJson: { userId: prevUserId, roleAssignmentId: prevRaId },
            reason,
            correlationId,
          });

          return updatedPtr;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async reconcileStaleHod(auth: AuthContext, departmentId: string, reason: string) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN may reconcile stale HOD pointers.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const rows = await tx.$queryRaw<Array<{ reconciled: boolean; status_code: string }>>`
            SELECT reconciled, status_code
            FROM public.app_reconcile_stale_hod_pointer(${departmentId}::uuid, ${reason}::text)
          `;
          return rows[0] ?? { reconciled: false, status_code: 'UNKNOWN' };
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async listDelegates(auth: AuthContext, departmentId: string) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      return tx.departmentDelegate.findMany({
        where: { departmentId },
        orderBy: { createdAt: 'desc' },
      });
    });
  }

  async createDelegate(
    auth: AuthContext,
    departmentId: string,
    input: {
      userId: string;
      capabilities: DelegateCapability[];
      validFrom: string;
      validTo: string;
      reason: string;
    },
    correlationId: string,
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN' && auth.activeRole !== 'HOD') {
      await this.delegateAccess.commitCapabilityDeniedAudit(
        auth,
        departmentId,
        'manage_sections',
        'SUB_DELEGATION_PROHIBITED',
        correlationId,
      );
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN or the department HOD may grant delegate capabilities.',
      });
    }

    if (auth.activeRole === 'HOD') {
      const inDept = auth.assignments.some(
        (a) => a.role === 'HOD' && a.scopeType === 'DEPARTMENT' && a.scopeId === departmentId,
      );
      if (!inDept) {
        throw new ForbiddenException({
          code: 'SCOPE_MISMATCH',
          message: 'HOD may only grant delegates within their own department.',
        });
      }
    }

    if (input.userId === auth.userId) {
      throw new UnprocessableEntityException({
        code: 'SELF_GRANT_FORBIDDEN',
        message: 'Users cannot grant delegate capabilities to themselves.',
      });
    }

    if (!isDelegateGrantDurationValid(input.validFrom, input.validTo)) {
      throw new UnprocessableEntityException({
        code: 'INVALID_DELEGATE_DURATION',
        message: 'Delegate validity must have validTo >= validFrom and at most 180 inclusive calendar days.',
      });
    }

    // Verify HOD permission ceiling for requested capabilities when granted by HOD
    for (const cap of input.capabilities) {
      const neededM1 = DELEGATE_CAPABILITY_TO_M1_PERMISSIONS[cap];
      const ok = neededM1.every((m1Cap) => PERMISSION_MATRIX[m1Cap].HOD !== 'NONE');
      if (!ok) {
        throw new BadRequestException({
          code: 'EXCEEDS_HOD_CEILING',
          message: `Capability ${cap} exceeds HOD authority ceiling.`,
        });
      }
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          let grantorHodId = auth.userId;
          if (auth.activeRole === 'MAIN_ADMIN') {
            const ptr = await tx.departmentHodPointer.findUnique({
              where: { departmentId },
            });
            grantorHodId = ptr?.status === 'ACTIVE' && ptr.userId ? ptr.userId : auth.userId;
          }

          const created = await tx.departmentDelegate.create({
            data: {
              departmentId,
              userId: input.userId,
              grantedByHodUserId: grantorHodId,
              capabilities: input.capabilities,
              validFrom: new Date(`${input.validFrom}T00:00:00.000Z`),
              validTo: new Date(`${input.validTo}T00:00:00.000Z`),
              reason: input.reason,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'department_delegate',
            entityId: created.id,
            scopeDepartmentId: departmentId,
            action: 'delegate.granted',
            newJson: {
              userId: created.userId,
              capabilities: created.capabilities,
              validFrom: input.validFrom,
              validTo: input.validTo,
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

  async revokeDelegate(
    auth: AuthContext,
    departmentId: string,
    delegateId: string,
    reason: string,
    correlationId: string,
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN' && auth.activeRole !== 'HOD') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN or department HOD may revoke delegates.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          await tx.$executeRaw`
            SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${'delegate:' + delegateId}), 203)
          `;
          const rows = await tx.$queryRaw<
            Array<{ id: string; user_id: string; revoked_at: Date | null }>
          >`
            SELECT id, user_id, revoked_at
            FROM public.department_delegates
            WHERE id = ${delegateId}::uuid
              AND department_id = ${departmentId}::uuid
          `;

          const row = rows[0];
          if (!row) {
            throw new NotFoundException({ code: 'NOT_FOUND', message: 'Delegate grant not found.' });
          }
          if (row.revoked_at) {
            throw new ConflictException({
              code: 'ALREADY_REVOKED',
              message: 'Delegate grant is already revoked.',
            });
          }

          const updated = await tx.departmentDelegate.update({
            where: { id: delegateId },
            data: {
              revokedAt: new Date(),
              revokedById: auth.userId,
              revokeReason: reason.trim(),
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'department_delegate',
            entityId: delegateId,
            scopeDepartmentId: departmentId,
            action: 'delegate.revoked',
            oldJson: { userId: row.user_id },
            reason,
            correlationId,
          });

          return updated;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }
}

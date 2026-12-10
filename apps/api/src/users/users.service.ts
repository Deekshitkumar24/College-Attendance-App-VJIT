import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Role, ScopeType } from '@attendpro/db';
import { AUTH_POLICY, evaluateAuthorization, isTemporaryRoleValid } from '@attendpro/domain';
import type {
  CreateRoleAssignmentRequest,
  InviteUserRequest,
  RoleAssignmentInput,
} from '@attendpro/shared';
import { maskEmail, maskPhone } from '@attendpro/shared';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { MailService } from '../notifications/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CryptoService } from '../security/crypto.service.js';

@Injectable()
export class UsersService {
  constructor(
    private readonly db: PrismaService,
    private readonly crypto: CryptoService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  private webOrigin(): string {
    return (process.env.APP_WEB_ORIGIN || process.env.WEB_ORIGIN || 'http://localhost:3000').replace(
      /\/$/,
      '',
    );
  }

  private assertCanGrantRoles(auth: AuthContext, roles: RoleAssignmentInput[]): void {
    const now = new Date();
    for (const r of roles) {
      if (r.validTo) {
        const validFrom = now;
        const validTo = new Date(r.validTo);
        const tempCheck = isTemporaryRoleValid(validFrom, validTo, r.reason);
        if (!tempCheck.valid) {
          throw new BadRequestException({
            code: 'INVALID_TEMP_ROLE',
            message: tempCheck.reason,
          });
        }
      }

      if (auth.activeRole === Role.HOD) {
        if (r.role !== Role.FACULTY && r.role !== Role.INCHARGE) {
          throw new ForbiddenException({
            code: 'HOD_ROLE_LIMIT',
            message: 'HODs can only assign FACULTY or INCHARGE roles inside their own department.',
          });
        }
        const scopeCheck = evaluateAuthorization({
          authenticated: true,
          accountActive: true,
          mfaSatisfied: auth.mfaSatisfied,
          activeRole: auth.activeRole,
          capability: 'ROLE_ASSIGNMENT_WRITE',
          assignments: auth.assignments,
          targetScope: { departmentId: r.scopeId ?? undefined },
        });
        if (!scopeCheck.allowed || r.scopeType !== ScopeType.DEPARTMENT || !r.scopeId) {
          throw new ForbiddenException({
            code: 'SCOPE_MISMATCH',
            message: 'HOD role grants must stay within an assigned department scope.',
          });
        }
      }
    }
  }

  async listUsers(auth: AuthContext) {
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const users = await tx.user.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          institutionalId: true,
          fullName: true,
          email: true,
          phone: true,
          status: true,
          mfaEnabled: true,
          lockedUntil: true,
          lastActiveRole: true,
          createdAt: true,
          roleAssignments: {
            where: { revokedAt: null },
            select: {
              id: true,
              role: true,
              scopeType: true,
              scopeId: true,
              validFrom: true,
              validTo: true,
              reason: true,
            },
          },
        },
      });

      return users.map((u) => ({
        id: u.id,
        institutionalId: u.institutionalId,
        fullName: u.fullName,
        emailMasked: u.email ? maskEmail(u.email) : null,
        phoneMasked: u.phone ? maskPhone(u.phone) : null,
        status: u.status,
        mfaEnabled: u.mfaEnabled,
        lockedUntil: u.lockedUntil,
        lastActiveRole: u.lastActiveRole,
        createdAt: u.createdAt,
        roleAssignments: u.roleAssignments,
      }));
    });
  }

  async inviteUser(auth: AuthContext, body: InviteUserRequest, correlationId: string) {
    this.assertCanGrantRoles(auth, body.assignments);

    const existingLookup = await this.db.pool.query<{ user_id: string }>(
      'SELECT user_id FROM public.auth_lookup_login_identity($1)',
      [body.institutionalId],
    );
    if (existingLookup.rows.length > 0) {
      throw new ConflictException({
        code: 'DUPLICATE_USER',
        message: 'A user with this institutional ID or email already exists.',
      });
    }

    if (body.email) {
      const emailLookup = await this.db.pool.query<{ user_id: string }>(
        'SELECT user_id FROM public.auth_lookup_login_identity($1)',
        [body.email],
      );
      if (emailLookup.rows.length > 0) {
        throw new ConflictException({
          code: 'DUPLICATE_EMAIL',
          message: 'A user with this email already exists.',
        });
      }
    }

    const rawToken = this.crypto.generateToken(32);
    const tokenHash = this.crypto.sha256Hex(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + AUTH_POLICY.ACTIVATION_TTL_HOURS * 60 * 60 * 1000);
    const primaryDeptId =
      body.assignments.find((r) => r.scopeType === ScopeType.DEPARTMENT)?.scopeId ?? null;

    const created = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      async (tx) => {
        const user = await tx.user.create({
          data: {
            institutionalId: body.institutionalId.trim(),
            fullName: body.fullName.trim(),
            email: body.email ? body.email.trim().toLowerCase() : null,
            phone: body.phone ? body.phone.trim() : null,
            status: 'INVITED',
            lastActiveRole: body.assignments[0]!.role,
          },
        });

        for (const roleInput of body.assignments) {
          await tx.roleAssignment.create({
            data: {
              userId: user.id,
              role: roleInput.role,
              scopeType: roleInput.scopeType,
              scopeId: roleInput.scopeId ?? null,
              validFrom: now,
              validTo: roleInput.validTo ? new Date(roleInput.validTo) : null,
              reason: roleInput.reason ?? null,
              grantedById: auth.userId,
            },
          });
        }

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
          scopeDepartmentId: primaryDeptId,
          action: 'user.invited',
          newJson: {
            institutionalId: user.institutionalId,
            roles: body.assignments.map((r) => ({ role: r.role, scopeType: r.scopeType })),
          },
          correlationId,
        });

        return user;
      },
    );

    if (created.email) {
      await this.mail.sendInviteEmail({
        to: created.email,
        fullName: created.fullName,
        activationUrl: `${this.webOrigin()}/activate/${rawToken}`,
        expiresHours: AUTH_POLICY.ACTIVATION_TTL_HOURS,
      });
    }

    return {
      user: {
        id: created.id,
        institutionalId: created.institutionalId,
        fullName: created.fullName,
        status: created.status,
      },
      expiresAt,
    };
  }

  async resendInvite(auth: AuthContext, targetUserId: string, correlationId: string) {
    const rawToken = this.crypto.generateToken(32);
    const tokenHash = this.crypto.sha256Hex(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + AUTH_POLICY.ACTIVATION_TTL_HOURS * 60 * 60 * 1000);

    const target = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: targetUserId },
          include: {
            roleAssignments: { where: { revokedAt: null }, select: { scopeId: true, scopeType: true } },
          },
        });
        if (!user) {
          throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
        }
        if (user.status !== 'INVITED') {
          throw new BadRequestException({
            code: 'ALREADY_ACTIVATED',
            message: 'Cannot resend activation link for an already-activated user.',
          });
        }

        const invalidated = await tx.activationToken.updateMany({
          where: { userId: targetUserId, usedAt: null, invalidatedAt: null },
          data: { invalidatedAt: now, invalidationReason: 'RESENT' },
        });

        await tx.activationToken.create({
          data: {
            userId: targetUserId,
            tokenHash,
            issuedById: auth.userId,
            expiresAt,
          },
        });

        const scopeDeptId =
          user.roleAssignments.find((a) => a.scopeType === ScopeType.DEPARTMENT)?.scopeId ?? null;

        await this.audit.recordInTx(tx, {
          actorId: auth.userId,
          actorRole: auth.activeRole,
          entityType: 'User',
          entityId: targetUserId,
          scopeDepartmentId: scopeDeptId,
          action: 'user.invite_resent',
          newJson: { invalidatedPreviousCount: invalidated.count },
          correlationId,
        });

        return user;
      },
    );

    if (target.email) {
      await this.mail.sendInviteEmail({
        to: target.email,
        fullName: target.fullName,
        activationUrl: `${this.webOrigin()}/activate/${rawToken}`,
        expiresHours: AUTH_POLICY.ACTIVATION_TTL_HOURS,
      });
    }

    return { resent: true, expiresAt };
  }

  async assignRole(
    auth: AuthContext,
    targetUserId: string,
    body: CreateRoleAssignmentRequest,
    correlationId: string,
  ) {
    this.assertCanGrantRoles(auth, [body]);
    const now = new Date();

    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const user = await tx.user.findUnique({ where: { id: targetUserId }, select: { id: true } });
      if (!user) {
        throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
      }

      const assignment = await tx.roleAssignment.create({
        data: {
          userId: targetUserId,
          role: body.role,
          scopeType: body.scopeType,
          scopeId: body.scopeId ?? null,
          validFrom: now,
          validTo: body.validTo ? new Date(body.validTo) : null,
          reason: body.reason ?? null,
          grantedById: auth.userId,
        },
      });

      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'RoleAssignment',
        entityId: assignment.id,
        scopeDepartmentId: body.scopeType === ScopeType.DEPARTMENT ? (body.scopeId ?? null) : null,
        action: 'role_assignment.created',
        newJson: {
          targetUserId,
          role: assignment.role,
          scopeType: assignment.scopeType,
          validTo: assignment.validTo?.toISOString() ?? null,
        },
        reason: body.reason ?? null,
        correlationId,
      });

      return assignment;
    });
  }

  async revokeRole(
    auth: AuthContext,
    targetUserId: string,
    assignmentId: string,
    reason: string,
    correlationId: string,
  ) {
    const now = new Date();
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const existing = await tx.roleAssignment.findFirst({
        where: { id: assignmentId, userId: targetUserId, revokedAt: null },
      });
      if (!existing) {
        throw new NotFoundException({
          code: 'ASSIGNMENT_NOT_FOUND',
          message: 'Active role assignment not found.',
        });
      }

      const updated = await tx.roleAssignment.update({
        where: { id: assignmentId },
        data: {
          revokedAt: now,
          revokedById: auth.userId,
          revokeReason: reason,
        },
      });

      await tx.authSession.updateMany({
        where: { userId: targetUserId, activeRole: existing.role, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'ROLE_REVOKED' },
      });

      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'RoleAssignment',
        entityId: assignmentId,
        scopeDepartmentId:
          existing.scopeType === ScopeType.DEPARTMENT ? existing.scopeId : null,
        action: 'role_assignment.revoked',
        oldJson: { role: existing.role, scopeType: existing.scopeType },
        reason,
        correlationId,
      });

      return updated;
    });
  }

  async setUserAccountStatus(
    auth: AuthContext,
    targetUserId: string,
    nextStatus: 'SUSPENDED' | 'DEACTIVATED' | 'ACTIVE',
    reason: string,
    correlationId: string,
  ) {
    if (targetUserId === auth.userId && nextStatus !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'SELF_SUSPEND_FORBIDDEN',
        message: 'You cannot suspend or deactivate your own signed-in account.',
      });
    }

    const now = new Date();
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const target = await tx.user.findUnique({
        where: { id: targetUserId },
        include: {
          roleAssignments: { where: { revokedAt: null }, select: { scopeType: true, scopeId: true } },
        },
      });
      if (!target) {
        throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
      }

      const updated = await tx.user.update({
        where: { id: targetUserId },
        data: {
          status: nextStatus,
          ...(nextStatus !== 'ACTIVE' ? { revokedBefore: now } : { lockedUntil: null, failedLoginCount: 0 }),
        },
        select: { id: true, institutionalId: true, status: true },
      });

      if (nextStatus !== 'ACTIVE') {
        await tx.authSession.updateMany({
          where: { userId: targetUserId, revokedAt: null },
          data: { revokedAt: now, revokeReason: `USER_${nextStatus}` },
        });
        await tx.activationToken.updateMany({
          where: { userId: targetUserId, usedAt: null, invalidatedAt: null },
          data: { invalidatedAt: now, invalidationReason: `USER_${nextStatus}` },
        });
        await tx.passwordResetToken.updateMany({
          where: { userId: targetUserId, usedAt: null, invalidatedAt: null },
          data: { invalidatedAt: now },
        });
        await tx.otpChallenge.updateMany({
          where: { userId: targetUserId, consumedAt: null, invalidatedAt: null },
          data: { invalidatedAt: now },
        });
      }

      const scopeDeptId =
        target.roleAssignments.find((a) => a.scopeType === ScopeType.DEPARTMENT)?.scopeId ?? null;

      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'User',
        entityId: targetUserId,
        scopeDepartmentId: scopeDeptId,
        action:
          nextStatus === 'SUSPENDED'
            ? 'user.suspended'
            : nextStatus === 'DEACTIVATED'
              ? 'user.deactivated'
              : 'user.reactivated',
        oldJson: { status: target.status },
        newJson: { status: nextStatus },
        reason,
        correlationId,
      });

      return updated;
    });
  }

  async getScopedDepartmentOverview(auth: AuthContext, departmentId: string) {
    const decision = evaluateAuthorization({
      authenticated: true,
      accountActive: true,
      mfaSatisfied: auth.mfaSatisfied,
      activeRole: auth.activeRole,
      capability: 'ORG_DEPARTMENT_READ',
      assignments: auth.assignments,
      targetScope: { departmentId },
    });

    if (!decision.allowed) {
      throw new ForbiddenException({
        code: decision.reason,
        message: 'Cross-department access is denied.',
      });
    }

    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const [members, recentAuditCount] = await Promise.all([
        tx.roleAssignment.findMany({
          where: { scopeType: ScopeType.DEPARTMENT, scopeId: departmentId, revokedAt: null },
          select: {
            id: true,
            role: true,
            user: { select: { id: true, institutionalId: true, fullName: true, status: true } },
          },
        }),
        tx.auditEvent.count({
          where: { scopeDepartmentId: departmentId },
        }),
      ]);

      return {
        departmentId,
        memberCount: members.length,
        recentAuditCount,
        members,
      };
    });
  }
}

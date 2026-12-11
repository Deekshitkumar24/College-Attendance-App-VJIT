import { ForbiddenException, Injectable, InternalServerErrorException } from '@nestjs/common';
import type { Prisma } from '@attendpro/db';
import {
  DELEGATE_CAPABILITY_TO_M1_PERMISSIONS,
  PERMISSION_MATRIX,
  evaluateAuthorization,
  getUtcDateString,
  type Capability,
  type DelegateCapability,
} from '@attendpro/domain';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { logSafe } from '../common/safe-logger.js';
import { PrismaService } from '../prisma/prisma.service.js';

interface DelegateRow {
  id: string;
  department_id: string;
  capabilities: string[];
  valid_from: Date | string;
  valid_to: Date | string;
  revoked_at: Date | null;
  expiry_logged_at: Date | null;
}

@Injectable()
export class DelegateAccessService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private toYmd(val: Date | string): string {
    if (typeof val === 'string') {
      return val.slice(0, 10);
    }
    const y = String(val.getFullYear()).padStart(4, '0');
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * Independent committed audit transaction for delegate expiry (`tx_expiry`).
   * Executes BEFORE any HTTP 403 DELEGATE_EXPIRED is returned and never shares a rolling-back business TX.
   * Overridable/interceptable in unit/integration failure simulations.
   */
  async runExpiryAuditTx(
    auth: AuthContext,
    delegateId: string,
  ): Promise<{ recorded: boolean; status_code: string }> {
    const res = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ recorded: boolean; status_code: string }>>`
          SELECT recorded, status_code
          FROM public.app_mark_delegate_expired_and_audit(${delegateId}::uuid)
        `;
        return rows[0] ?? { recorded: false, status_code: 'UNKNOWN' };
      },
    );
    return res;
  }

  /**
   * Independent committed audit transaction when delegate capability or ceiling denies an action.
   */
  async commitCapabilityDeniedAudit(
    auth: AuthContext,
    departmentId: string | null,
    capability: DelegateCapability,
    reason: string,
    correlationId: string,
  ): Promise<void> {
    try {
      await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
        await this.audit.recordInTx(tx, {
          actorId: auth.userId,
          actorRole: auth.activeRole,
          entityType: 'department_delegate',
          entityId: departmentId ?? 'unknown',
          scopeDepartmentId: departmentId,
          action: 'delegate.capability_denied',
          newJson: { capability, reason },
          reason,
          correlationId,
        });
      });
    } catch (err) {
      logSafe('error', 'delegate.denied_audit_failed', {
        correlationId,
        capability,
        error: err instanceof Error ? err.message : 'unknown',
      });
    }
  }

  /**
   * Enforces authorization inside a business TX (`tx`) for department-scoped writes supporting:
   * - MAIN_ADMIN (INSTITUTION)
   * - active HOD of `departmentId`
   * - assigned section INCHARGE (when `allowSectionInchargeId` provided)
   * - overlay delegate (`FACULTY` / `INCHARGE`) holding exact `delegateCap` + live HOD ceiling (`FOR SHARE`)
   *
   * Note: Expiry (`tx_expiry`) runs independently BEFORE business work and fails closed on error.
   */
  async assertCanActOnDepartment(params: {
    auth: AuthContext;
    departmentId: string;
    m1Capability: Capability;
    delegateCapability: DelegateCapability;
    correlationId: string;
    allowAssignedSectionInchargeId?: string;
    overrideHodCeilings?: readonly Capability[];
  }): Promise<'DIRECT' | 'DELEGATE'> {
    const { auth, departmentId, m1Capability, delegateCapability, correlationId } = params;

    // 1. Direct M1 institutional or HOD permission check
    const directCheck = evaluateAuthorization({
      authenticated: true,
      accountActive: true,
      mfaSatisfied: auth.mfaSatisfied,
      activeRole: auth.activeRole,
      capability: m1Capability,
      assignments: auth.assignments,
      targetScope: {
        departmentId,
        sectionId: params.allowAssignedSectionInchargeId,
      },
    });

    if (directCheck.allowed && auth.activeRole !== 'INCHARGE') {
      return 'DIRECT';
    }

    if (
      directCheck.allowed &&
      auth.activeRole === 'INCHARGE' &&
      params.allowAssignedSectionInchargeId
    ) {
      const assigned = await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const rows = await tx.$queryRaw<Array<{ ok: boolean }>>`
            SELECT EXISTS(
              SELECT 1 FROM public.sections
              WHERE id = ${params.allowAssignedSectionInchargeId}::uuid
                AND (primary_incharge_id = ${auth.userId}::uuid OR co_incharge_id = ${auth.userId}::uuid)
            ) AS ok
          `;
          return rows[0]?.ok === true;
        },
      );
      if (assigned) {
        return 'DIRECT';
      }
    }

    // 2. Must be FACULTY or INCHARGE for overlay delegate path
    if (auth.activeRole !== 'FACULTY' && auth.activeRole !== 'INCHARGE') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'You do not have permission to perform this action.',
      });
    }

    // Must hold an active underlying M1 DEPARTMENT assignment in caller's own scope? Check via DB + assignments
    const hasDeptRole = auth.assignments.some(
      (a) =>
        a.role === auth.activeRole &&
        a.scopeType === 'DEPARTMENT' &&
        a.scopeId === departmentId,
    );
    if (!hasDeptRole) {
      await this.commitCapabilityDeniedAudit(
        auth,
        departmentId,
        delegateCapability,
        'CROSS_DEPARTMENT_OR_MISSING_ROLE',
        correlationId,
      );
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Overlay delegates cannot act outside their assigned department.',
      });
    }

    const utcToday = getUtcDateString();

    // 3. Check for unlogged expired grant BEFORE starting business TX (`tx_expiry` invariant)
    const grants = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      async (tx) =>
        tx.$queryRaw<DelegateRow[]>`
          SELECT id, department_id, capabilities, valid_from, valid_to, revoked_at, expiry_logged_at
          FROM public.department_delegates
          WHERE department_id = ${departmentId}::uuid
            AND user_id = ${auth.userId}::uuid
            AND revoked_at IS NULL
          ORDER BY valid_to DESC
        `,
    );

    const expiredUnlogged = grants.find(
      (g) => this.toYmd(g.valid_to) < utcToday && g.expiry_logged_at === null,
    );
    if (expiredUnlogged) {
      try {
        await this.runExpiryAuditTx(auth, expiredUnlogged.id);
      } catch (err) {
        logSafe('error', 'delegate.tx_expiry_failed', {
          correlationId,
          delegateId: expiredUnlogged.id,
          error: err instanceof Error ? err.message : 'unknown',
        });
        throw new InternalServerErrorException({
          code: 'DELEGATE_EXPIRY_AUDIT_FAILED',
          message: 'Delegate grant expired and expiry audit could not be persisted; action denied.',
        });
      }
      throw new ForbiddenException({
        code: 'DELEGATE_EXPIRED',
        message: 'Your department delegate authority has expired.',
      });
    }

    // Check already-logged expired grant
    const activeGrant = grants.find(
      (g) => this.toYmd(g.valid_from) <= utcToday && this.toYmd(g.valid_to) >= utcToday,
    );
    if (!activeGrant) {
      const anyExpired = grants.find((g) => this.toYmd(g.valid_to) < utcToday);
      if (anyExpired) {
        throw new ForbiddenException({
          code: 'DELEGATE_EXPIRED',
          message: 'Your department delegate authority has expired.',
        });
      }
      await this.commitCapabilityDeniedAudit(
        auth,
        departmentId,
        delegateCapability,
        'NO_ACTIVE_DELEGATE_GRANT',
        correlationId,
      );
      throw new ForbiddenException({
        code: 'DELEGATE_CAPABILITY_DENIED',
        message: 'No active department delegate grant exists for this action.',
      });
    }

    if (!activeGrant.capabilities.includes(delegateCapability)) {
      await this.commitCapabilityDeniedAudit(
        auth,
        departmentId,
        delegateCapability,
        `CAPABILITY_MISSING:${delegateCapability}`,
        correlationId,
      );
      throw new ForbiddenException({
        code: 'DELEGATE_CAPABILITY_DENIED',
        message: `Delegate capability "${delegateCapability}" is required.`,
      });
    }

    // 4. Verify live HOD ceiling (including dual ceiling for manage_section_incharges)
    const requiredCeilings = DELEGATE_CAPABILITY_TO_M1_PERMISSIONS[delegateCapability];
    const effectiveHodPermissions = params.overrideHodCeilings;
    const ceilingMatrixOk = requiredCeilings.every((cap) =>
      effectiveHodPermissions
        ? effectiveHodPermissions.includes(cap)
        : PERMISSION_MATRIX[cap].HOD !== 'NONE',
    );
    if (!ceilingMatrixOk) {
      await this.commitCapabilityDeniedAudit(
        auth,
        departmentId,
        delegateCapability,
        'HOD_AUTHORITY_CEILING_UNAVAILABLE',
        correlationId,
      );
      throw new ForbiddenException({
        code: 'HOD_CEILING_EXCEEDED',
        message: 'Live HOD authority ceiling does not permit this delegated capability.',
      });
    }

    return 'DELEGATE';
  }

  /**
   * Acquires `FOR SHARE` inside the caller's live business TX on their active delegate row
   * so concurrent `revokeDelegate` (`FOR UPDATE`) serializes fail-closed.
   */
  async lockActiveDelegateInTx(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    departmentId: string,
    delegateCapability: DelegateCapability,
  ): Promise<boolean> {
    if (auth.activeRole !== 'FACULTY' && auth.activeRole !== 'INCHARGE') {
      return false;
    }
    const candidateRows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT dd.id
      FROM public.department_delegates dd
      WHERE dd.department_id = ${departmentId}::uuid
        AND dd.user_id = ${auth.userId}::uuid
        AND dd.revoked_at IS NULL
        AND dd.valid_from <= (pg_catalog.timezone('UTC', pg_catalog.now()))::date
        AND dd.valid_to >= (pg_catalog.timezone('UTC', pg_catalog.now()))::date
        AND ${delegateCapability} = ANY(dd.capabilities)
      ORDER BY dd.valid_to DESC
      LIMIT 1
    `;
    const candidate = candidateRows[0];
    if (!candidate) {
      return false;
    }
    await tx.$executeRaw`
      SELECT pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtext(${'delegate:' + candidate.id}), 203)
    `;
    const dbCap = await tx.$queryRaw<Array<{ ok: boolean }>>`
      SELECT (
        EXISTS(
          SELECT 1 FROM public.department_delegates dd
          WHERE dd.id = ${candidate.id}::uuid AND dd.revoked_at IS NULL
        )
        AND public.app_caller_has_delegate_capability(${departmentId}::uuid, ${delegateCapability})
      ) AS ok
    `;
    return dbCap[0]?.ok === true;
  }
}

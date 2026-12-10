import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role, ScopeType } from '@attendpro/db';
import { AUTH_POLICY, isMfaRequiredForRole } from '@attendpro/domain';
import type { Request, Response } from 'express';
import { PrismaService } from '../prisma/prisma.service.js';
import { CryptoService } from '../security/crypto.service.js';
import { SESSION_COOKIE_NAME } from './auth.types.js';
import { ALLOW_PENDING_MFA_KEY, IS_PUBLIC_KEY } from './decorators.js';

interface ResolvedSessionRow {
  session_id: string;
  user_id: string;
  active_role: Role;
  client_summary: string;
  mfa_verified_at: Date | null;
  last_seen_at: Date;
  idle_expires_at: Date;
  absolute_expires_at: Date;
  revoked_at: Date | null;
  user_status: string;
  user_mfa_enabled: boolean;
  user_revoked_before: Date | null;
  institutional_id: string;
  full_name: string;
  email: string | null;
}

interface RoleRow {
  role: Role;
  scope_type: ScopeType;
  scope_id: string | null;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const req = context.switchToHttp().getRequest<Request>();
    const res = context.switchToHttp().getResponse<Response>();
    const rawCookie = (req.cookies as Record<string, string | undefined> | undefined)?.[
      SESSION_COOKIE_NAME
    ];
    if (!rawCookie || rawCookie.length < 32) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Authentication required. Please sign in.',
      });
    }

    const tokenHash = this.crypto.sha256Hex(rawCookie);
    const sessionRes = await this.db.pool.query<ResolvedSessionRow>(
      'SELECT * FROM public.auth_resolve_session_by_token_hash($1)',
      [tokenHash],
    );
    const session = sessionRes.rows[0];
    if (!session) {
      res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
      throw new UnauthorizedException({
        code: 'INVALID_SESSION',
        message: 'Your session is no longer valid. Please sign in again.',
      });
    }

    const now = new Date();
    const invalidatedByRevocation =
      session.revoked_at !== null ||
      (session.user_revoked_before !== null &&
        session.last_seen_at.getTime() < session.user_revoked_before.getTime());
    // Check idle & absolute expiration and revocation cleanly
    const isExpired =
      session.idle_expires_at.getTime() <= now.getTime() ||
      session.absolute_expires_at.getTime() <= now.getTime();

    if (session.revoked_at !== null || isExpired || invalidatedByRevocation) {
      if (isExpired && session.revoked_at === null) {
        await this.db.withRls(
          { userId: session.user_id, activeRole: session.active_role },
          (tx) =>
            tx.authSession.update({
              where: { id: session.session_id },
              data: { revokedAt: now, revokeReason: 'EXPIRED' },
            }),
        );
      }
      res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
      throw new UnauthorizedException({
        code: isExpired ? 'SESSION_EXPIRED' : 'SESSION_REVOKED',
        message: isExpired
          ? 'Your session timed out due to inactivity or session duration limit. Please sign in again.'
          : 'Your session was revoked. Please sign in again.',
      });
    }

    if (session.user_status === 'SUSPENDED' || session.user_status === 'DEACTIVATED') {
      res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
      throw new UnauthorizedException({
        code: 'ACCOUNT_INACTIVE',
        message: 'Your account is suspended or deactivated.',
      });
    }

    const roleRes = await this.db.pool.query<RoleRow>(
      'SELECT role, scope_type, scope_id FROM public.auth_list_active_roles_for_user($1)',
      [session.user_id],
    );
    const assignments = roleRes.rows.map((r: RoleRow) => ({
      role: r.role,
      scopeType: r.scope_type,
      scopeId: r.scope_id,
      validFrom: new Date(0),
      validTo: null,
      revokedAt: null,
    }));

    const availableRoles: Role[] = Array.from(
      new Set<Role>(assignments.map((a: { role: Role }) => a.role)),
    );
    if (!availableRoles.includes(session.active_role)) {
      throw new ForbiddenException({
        code: 'ROLE_REVOKED',
        message: 'Your active role is no longer assigned.',
      });
    }

    // Slide idle window forward in DB within transaction-local RLS context
    const nextIdleExpires = new Date(
      Math.min(
        now.getTime() + AUTH_POLICY.DEFAULT_SESSION_IDLE_MINUTES * 60 * 1000,
        session.absolute_expires_at.getTime(),
      ),
    );
    await this.db.withRls({ userId: session.user_id, activeRole: session.active_role }, (tx) =>
      tx.authSession.update({
        where: { id: session.session_id },
        data: { lastSeenAt: now, idleExpiresAt: nextIdleExpires },
      }),
    );

    const requiresMfa = isMfaRequiredForRole(session.active_role) || session.user_mfa_enabled;
    const mfaSatisfied = !requiresMfa || session.mfa_verified_at !== null;

    req.auth = {
      sessionId: session.session_id,
      userId: session.user_id,
      institutionalId: session.institutional_id,
      fullName: session.full_name,
      email: session.email,
      activeRole: session.active_role,
      mfaEnabled: session.user_mfa_enabled,
      mfaVerifiedAt: session.mfa_verified_at,
      mfaSatisfied,
      assignments,
      availableRoles,
    };

    const allowPendingMfa = this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_MFA_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!allowPendingMfa && !mfaSatisfied) {
      throw new ForbiddenException({
        code: 'MFA_REQUIRED',
        message: 'Multi-factor verification is required before accessing this page.',
      });
    }

    return true;
  }
}

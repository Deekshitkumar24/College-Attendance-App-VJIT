import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Role, ScopeType } from '@attendpro/db';
import {
  AUTH_POLICY,
  getRoleHomePath,
  isMfaRequiredForRole,
  validatePasswordStrength,
} from '@attendpro/domain';
import { maskEmail } from '@attendpro/shared';
import { AuditService } from '../audit/audit.service.js';
import { MailService } from '../notifications/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RateLimitService } from '../redis/rate-limit.service.js';
import { CryptoService } from '../security/crypto.service.js';
import type { AuthContext } from './auth.types.js';

interface LookupIdentityRow {
  user_id: string;
  institutional_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  password_hash: string | null;
  mfa_enabled: boolean;
  mfa_secret_enc: string | null;
  status: string;
  locked_until: Date | null;
  failed_login_count: number;
  last_active_role: Role | null;
  revoked_before: Date | null;
}

interface RoleRow {
  role: Role;
  scope_type: ScopeType;
  scope_id: string | null;
}

interface FailureRow {
  failed_count: number;
  locked_until: Date | null;
  locked_now: boolean;
}

interface ActivationTokenRow {
  token_id: string;
  user_id: string;
  expires_at: Date;
  used_at: Date | null;
  invalidated_at: Date | null;
  invalidation_reason: string | null;
  user_status: string;
  institutional_id: string;
  full_name: string;
  email: string | null;
}

interface ResetTokenRow {
  token_id: string;
  user_id: string;
  expires_at: Date;
  used_at: Date | null;
  invalidated_at: Date | null;
  user_status: string;
  institutional_id: string;
  email: string | null;
}

export interface SessionCookieIssue {
  rawSessionToken: string;
  csrfToken: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly db: PrismaService,
    private readonly crypto: CryptoService,
    private readonly rateLimit: RateLimitService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
  ) {}

  private webOrigin(): string {
    return (process.env.APP_WEB_ORIGIN || process.env.WEB_ORIGIN || 'http://localhost:3000').replace(
      /\/$/,
      '',
    );
  }

  private async enforceRateLimit(
    action: string,
    accountKey: string,
    clientIp: string,
    correlationId: string,
  ): Promise<void> {
    const ipDecision = await this.rateLimit.checkIpLimit(action, clientIp);
    const acctDecision = await this.rateLimit.checkAccountLimit(action, accountKey);

    if (!ipDecision.allowed || !acctDecision.allowed) {
      const retryAfter = Math.max(ipDecision.retryAfterSeconds, acctDecision.retryAfterSeconds);
      await this.audit.recordSystemEvent({
        entityType: 'RateLimit',
        entityId: action,
        action: 'auth.rate_limited',
        newJson: {
          action,
          scope: !acctDecision.allowed ? 'account' : 'ip',
          retryAfterSeconds: retryAfter,
        },
        reason: 'Rate limit threshold exceeded',
        correlationId,
      });
      throw new HttpException(
        {
          code: 'RATE_LIMITED',
          message: `Too many attempts. Please wait ${retryAfter} seconds and try again.`,
          details: { retryAfterSeconds: retryAfter },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async login(
    input: { identifier: string; password: string },
    clientSummary: string,
    clientIp: string,
    correlationId: string,
  ): Promise<{
    cookies: SessionCookieIssue;
    payload: {
      status: 'AUTHENTICATED' | 'MFA_REQUIRED';
      mfaEnrolled: boolean;
      activeRole: Role;
      availableRoles: Role[];
      redirectTo: string;
      user: {
        id: string;
        institutionalId: string;
        fullName: string;
        emailMasked: string | null;
      };
    };
  }> {
    await this.enforceRateLimit('login', input.identifier, clientIp, correlationId);

    const lookup = await this.db.pool.query<LookupIdentityRow>(
      'SELECT * FROM public.auth_lookup_login_identity($1)',
      [input.identifier],
    );
    const user = lookup.rows[0];
    const now = new Date();

    if (!user || !user.password_hash) {
      await this.audit.recordSystemEvent({
        entityType: 'AuthSession',
        entityId: 'unknown',
        action: 'auth.login_failed',
        newJson: { reason: 'IDENTITY_NOT_FOUND_OR_UNACTIVATED' },
        correlationId,
      });
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid institutional ID/email or password.',
      });
    }

    const passwordMatches = await this.crypto.verifyPassword(user.password_hash, input.password);
    if (!passwordMatches) {
      const failRes = await this.db.pool.query<FailureRow>(
        'SELECT * FROM public.auth_record_login_failure($1, $2, $3)',
        [user.user_id, AUTH_POLICY.LOCKOUT_DURATION_MINUTES, AUTH_POLICY.LOCKOUT_THRESHOLD],
      );
      const failure = failRes.rows[0];

      await this.audit.recordSystemEvent({
        entityType: 'User',
        entityId: user.user_id,
        action: 'auth.login_failed',
        newJson: {
          failedCount: failure?.failed_count ?? user.failed_login_count + 1,
          lockedNow: Boolean(failure?.locked_now),
        },
        correlationId,
      });

      if (failure?.locked_now && failure.locked_until) {
        if (user.email) {
          await this.mail.sendLockoutAlertEmail({
            to: user.email,
            fullName: user.full_name,
            lockedUntilIso: failure.locked_until.toISOString(),
            failedAttempts: failure.failed_count,
          });
        }
        await this.audit.recordSystemEvent({
          entityType: 'User',
          entityId: user.user_id,
          action: 'auth.account_locked',
          newJson: {
            lockedUntil: failure.locked_until.toISOString(),
            failedAttempts: failure.failed_count,
          },
          reason: 'Exceeded maximum consecutive failed sign-in attempts',
          correlationId,
        });
      }

      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid institutional ID/email or password.',
      });
    }

    if (user.status === 'SUSPENDED' || user.status === 'DEACTIVATED' || user.status === 'INVITED') {
      throw new ForbiddenException({
        code: 'ACCOUNT_INACTIVE',
        message: 'This account is inactive, suspended, or awaiting activation.',
      });
    }

    if (
      user.status === 'LOCKED' &&
      user.locked_until &&
      user.locked_until.getTime() > now.getTime()
    ) {
      throw new HttpException(
        {
          code: 'ACCOUNT_LOCKED',
          message: `Account is temporarily locked until ${user.locked_until.toISOString()}.`,
          details: { lockedUntil: user.locked_until.toISOString() },
        },
        HttpStatus.LOCKED,
      );
    }

    const rolesRes = await this.db.pool.query<RoleRow>(
      'SELECT role, scope_type, scope_id FROM public.auth_list_active_roles_for_user($1)',
      [user.user_id],
    );
    const availableRoles: Role[] = [...new Set(rolesRes.rows.map((r: RoleRow) => r.role))];
    if (availableRoles.length === 0) {
      throw new ForbiddenException({
        code: 'NO_ACTIVE_ROLE',
        message: 'No active role assignment exists for this account.',
      });
    }

    const activeRole: Role =
      user.last_active_role && availableRoles.includes(user.last_active_role)
        ? user.last_active_role
        : availableRoles[0]!;

    const requiresMfa = isMfaRequiredForRole(activeRole) || user.mfa_enabled;
    const rawSessionToken = this.crypto.generateToken(32);
    const csrfToken = this.crypto.generateToken(24);
    const tokenHash = this.crypto.sha256Hex(rawSessionToken);
    const idleExpiresAt = new Date(
      now.getTime() + AUTH_POLICY.DEFAULT_SESSION_IDLE_MINUTES * 60 * 1000,
    );
    const absoluteExpiresAt = new Date(
      now.getTime() + AUTH_POLICY.SESSION_ABSOLUTE_HOURS * 60 * 60 * 1000,
    );

    await this.db.withRls({ userId: user.user_id, activeRole }, async (tx) => {
      await tx.user.update({
        where: { id: user.user_id },
        data: {
          status: 'ACTIVE',
          failedLoginCount: 0,
          lockedUntil: null,
          lastActiveRole: activeRole,
        },
      });
      await tx.authSession.create({
        data: {
          userId: user.user_id,
          tokenHash,
          activeRole,
          clientSummary,
          mfaVerifiedAt: requiresMfa ? null : now,
          lastSeenAt: now,
          idleExpiresAt,
          absoluteExpiresAt,
        },
      });
      await this.audit.recordInTx(tx, {
        actorId: user.user_id,
        actorRole: activeRole,
        entityType: 'AuthSession',
        entityId: user.user_id,
        action: requiresMfa ? 'auth.login_mfa_pending' : 'auth.login_succeeded',
        newJson: { activeRole },
        correlationId,
      });
    });

    return {
      cookies: { rawSessionToken, csrfToken },
      payload: {
        status: requiresMfa ? 'MFA_REQUIRED' : 'AUTHENTICATED',
        mfaEnrolled: Boolean(user.mfa_secret_enc),
        activeRole,
        availableRoles,
        redirectTo: getRoleHomePath(activeRole),
        user: {
          id: user.user_id,
          institutionalId: user.institutional_id,
          fullName: user.full_name,
          emailMasked: user.email ? maskEmail(user.email) : null,
        },
      },
    };
  }

  async verifyMfa(
    auth: AuthContext,
    input: { code: string },
    correlationId: string,
  ): Promise<{
    cookies: SessionCookieIssue;
    payload: { status: 'AUTHENTICATED'; activeRole: Role; redirectTo: string };
  }> {
    const now = new Date();
    const newRawToken = this.crypto.generateToken(32);
    const csrfToken = this.crypto.generateToken(24);
    const newTokenHash = this.crypto.sha256Hex(newRawToken);

    const verifiedVia = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: auth.userId },
          select: { mfaSecretEnc: true, mfaEnabled: true },
        });
        if (!user?.mfaSecretEnc) {
          throw new BadRequestException({
            code: 'MFA_NOT_ENROLLED',
            message: 'TOTP MFA is not yet enrolled on this account. Complete MFA setup first.',
          });
        }

        let usedMethod: 'totp' | 'recovery_code' | null = null;
        if (/^\d{6}$/.test(input.code.trim())) {
          if (this.crypto.verifyTotpCode(user.mfaSecretEnc, input.code)) {
            usedMethod = 'totp';
          }
        } else {
          const normalized = this.crypto.normalizeRecoveryCode(input.code);
          const hash = this.crypto.sha256Hex(normalized);
          const consumedRes = await tx.$queryRaw<Array<{ ok: boolean }>>`
            SELECT public.auth_consume_recovery_code(${auth.userId}::uuid, ${hash}) AS ok
          `;
          if (consumedRes[0]?.ok === true) {
            usedMethod = 'recovery_code';
          }
        }

        if (!usedMethod) {
          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'AuthSession',
            entityId: auth.sessionId,
            action: 'auth.mfa_failed',
            correlationId,
          });
          throw new UnauthorizedException({
            code: 'INVALID_MFA_CODE',
            message: 'Invalid verification or recovery code.',
          });
        }

        await tx.authSession.update({
          where: { id: auth.sessionId },
          data: {
            tokenHash: newTokenHash,
            mfaVerifiedAt: now,
            lastSeenAt: now,
            idleExpiresAt: new Date(
              now.getTime() + AUTH_POLICY.DEFAULT_SESSION_IDLE_MINUTES * 60 * 1000,
            ),
          },
        });

        await this.audit.recordInTx(tx, {
          actorId: auth.userId,
          actorRole: auth.activeRole,
          entityType: 'AuthSession',
          entityId: auth.sessionId,
          action: usedMethod === 'recovery_code' ? 'auth.mfa_recovery_code_used' : 'auth.mfa_verified',
          correlationId,
        });
        return usedMethod;
      },
    );

    void verifiedVia;
    return {
      cookies: { rawSessionToken: newRawToken, csrfToken },
      payload: {
        status: 'AUTHENTICATED',
        activeRole: auth.activeRole,
        redirectTo: getRoleHomePath(auth.activeRole),
      },
    };
  }

  async setupMfa(auth: AuthContext, correlationId: string): Promise<{
    secretBase32: string;
    otpauthUri: string;
    qrDataUrl: string;
  }> {
    const label = auth.email || auth.institutionalId;
    const provisioned = await this.crypto.createTotpProvisioning(label);

    await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      await tx.user.update({
        where: { id: auth.userId },
        data: { mfaSecretEnc: provisioned.encryptedSecret },
      });
      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'User',
        entityId: auth.userId,
        action: 'auth.mfa_setup_initiated',
        correlationId,
      });
    });

    return {
      secretBase32: provisioned.secretBase32,
      otpauthUri: provisioned.otpauthUri,
      qrDataUrl: provisioned.qrDataUrl,
    };
  }

  async enableMfa(
    auth: AuthContext,
    code: string,
    correlationId: string,
  ): Promise<{
    cookies: SessionCookieIssue;
    recoveryCodes: string[];
    redirectTo: string;
  }> {
    const recoveryCodes = this.crypto.generateRecoveryCodes(10);
    const newRawToken = this.crypto.generateToken(32);
    const csrfToken = this.crypto.generateToken(24);
    const newTokenHash = this.crypto.sha256Hex(newRawToken);
    const now = new Date();
    const batchId = crypto.randomUUID();

    await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: auth.userId },
        select: { mfaSecretEnc: true },
      });
      if (!user?.mfaSecretEnc) {
        throw new BadRequestException({
          code: 'MFA_SETUP_REQUIRED',
          message: 'Initiate MFA setup before enabling.',
        });
      }
      if (!this.crypto.verifyTotpCode(user.mfaSecretEnc, code)) {
        throw new UnauthorizedException({
          code: 'INVALID_MFA_CODE',
          message: 'Verification code did not match authenticator secret.',
        });
      }

      await tx.mfaRecoveryCode.updateMany({
        where: { userId: auth.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((raw) => ({
          userId: auth.userId,
          batchId,
          codeHash: this.crypto.sha256Hex(raw),
        })),
      });
      await tx.user.update({
        where: { id: auth.userId },
        data: { mfaEnabled: true },
      });
      await tx.authSession.update({
        where: { id: auth.sessionId },
        data: {
          tokenHash: newTokenHash,
          mfaVerifiedAt: now,
          lastSeenAt: now,
        },
      });
      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'User',
        entityId: auth.userId,
        action: 'user.mfa_enrolled',
        correlationId,
      });
    });

    return {
      cookies: { rawSessionToken: newRawToken, csrfToken },
      recoveryCodes,
      redirectTo: getRoleHomePath(auth.activeRole),
    };
  }

  async disableMfa(auth: AuthContext, code: string, correlationId: string): Promise<{ disabled: true }> {
    const now = new Date();
    await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: auth.userId },
        select: { mfaEnabled: true, mfaSecretEnc: true },
      });
      if (!user?.mfaEnabled || !user.mfaSecretEnc) {
        throw new BadRequestException({ code: 'MFA_NOT_ENABLED', message: 'MFA is not enabled.' });
      }
      if (!this.crypto.verifyTotpCode(user.mfaSecretEnc, code)) {
        throw new UnauthorizedException({
          code: 'INVALID_MFA_CODE',
          message: 'Valid MFA code is required to disable TOTP.',
        });
      }
      await tx.user.update({
        where: { id: auth.userId },
        data: { mfaEnabled: false, mfaSecretEnc: null },
      });
      await tx.mfaRecoveryCode.updateMany({
        where: { userId: auth.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      if (isMfaRequiredForRole(auth.activeRole)) {
        await tx.authSession.update({
          where: { id: auth.sessionId },
          data: { mfaVerifiedAt: null },
        });
      }
      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'User',
        entityId: auth.userId,
        action: 'user.mfa_disabled',
        correlationId,
      });
    });

    return { disabled: true };
  }

  async regenerateRecoveryCodes(
    auth: AuthContext,
    code: string,
    correlationId: string,
  ): Promise<{ recoveryCodes: string[] }> {
    const recoveryCodes = this.crypto.generateRecoveryCodes(10);
    const batchId = crypto.randomUUID();
    const now = new Date();

    await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: auth.userId },
        select: { mfaEnabled: true, mfaSecretEnc: true },
      });
      if (!user?.mfaEnabled || !user.mfaSecretEnc) {
        throw new BadRequestException({ code: 'MFA_NOT_ENABLED', message: 'Enable MFA first.' });
      }
      if (!this.crypto.verifyTotpCode(user.mfaSecretEnc, code)) {
        throw new UnauthorizedException({
          code: 'INVALID_MFA_CODE',
          message: 'Valid TOTP code is required to regenerate recovery codes.',
        });
      }
      await tx.mfaRecoveryCode.updateMany({
        where: { userId: auth.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.mfaRecoveryCode.createMany({
        data: recoveryCodes.map((raw) => ({
          userId: auth.userId,
          batchId,
          codeHash: this.crypto.sha256Hex(raw),
        })),
      });
      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'User',
        entityId: auth.userId,
        action: 'auth.mfa_recovery_codes_generated',
        correlationId,
      });
    });

    return { recoveryCodes };
  }

  async switchRole(
    auth: AuthContext,
    targetRole: Role,
    correlationId: string,
  ): Promise<{
    cookies: SessionCookieIssue;
    activeRole: Role;
    redirectTo: string;
  }> {
    if (!auth.availableRoles.includes(targetRole)) {
      throw new ForbiddenException({
        code: 'ROLE_NOT_ASSIGNED',
        message: 'You do not hold an active assignment for that role.',
      });
    }
    if (isMfaRequiredForRole(targetRole) && auth.mfaVerifiedAt === null) {
      throw new ForbiddenException({
        code: 'MFA_REQUIRED',
        message: 'Complete MFA verification before switching to this privileged role.',
      });
    }

    const newRawToken = this.crypto.generateToken(32);
    const csrfToken = this.crypto.generateToken(24);
    const newTokenHash = this.crypto.sha256Hex(newRawToken);
    const now = new Date();

    await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      await tx.user.update({
        where: { id: auth.userId },
        data: { lastActiveRole: targetRole },
      });
      await tx.authSession.update({
        where: { id: auth.sessionId },
        data: {
          tokenHash: newTokenHash,
          activeRole: targetRole,
          lastSeenAt: now,
        },
      });
      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: targetRole,
        entityType: 'AuthSession',
        entityId: auth.sessionId,
        action: 'user.role_switched',
        oldJson: { activeRole: auth.activeRole },
        newJson: { activeRole: targetRole },
        correlationId,
      });
    });

    return {
      cookies: { rawSessionToken: newRawToken, csrfToken },
      activeRole: targetRole,
      redirectTo: getRoleHomePath(targetRole),
    };
  }

  async activateAccount(
    token: string,
    password: string,
    correlationId: string,
  ): Promise<{ activated: true; institutionalId: string; mfaRecommended: boolean }> {
    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      throw new BadRequestException({
        code: 'WEAK_PASSWORD',
        message: strength.reason,
      });
    }

    const tokenHash = this.crypto.sha256Hex(token.trim());
    const lookup = await this.db.pool.query<ActivationTokenRow>(
      'SELECT * FROM public.auth_resolve_activation_token($1)',
      [tokenHash],
    );
    const row = lookup.rows[0];
    if (!row) {
      throw new BadRequestException({
        code: 'INVITE_INVALID',
        message: 'Activation link is invalid.',
      });
    }
    if (row.used_at !== null || row.invalidated_at !== null) {
      throw new BadRequestException({
        code: 'INVITE_INVALIDATED',
        message: 'This activation link has already been used or replaced by a newer invitation.',
      });
    }
    const now = new Date();
    if (row.expires_at.getTime() <= now.getTime()) {
      await this.audit.recordSystemEvent({
        entityType: 'ActivationToken',
        entityId: row.token_id,
        action: 'user.invite_expired_rejected',
        newJson: { userId: row.user_id },
        correlationId,
      });
      throw new BadRequestException({
        code: 'INVITE_EXPIRED',
        message:
          'This activation link has expired after 72 hours. Ask your administrator or HOD to resend an invitation.',
      });
    }

    const roleRes = await this.db.pool.query<RoleRow>(
      'SELECT role, scope_type, scope_id FROM public.auth_list_active_roles_for_user($1)',
      [row.user_id],
    );
    const primaryRole = roleRes.rows[0]?.role ?? Role.STUDENT;
    const passwordHash = await this.crypto.hashPassword(password);

    await this.db.withRls({ userId: row.user_id, activeRole: primaryRole }, async (tx) => {
      await tx.activationToken.update({
        where: { id: row.token_id },
        data: { usedAt: now },
      });
      await tx.user.update({
        where: { id: row.user_id },
        data: {
          passwordHash,
          status: 'ACTIVE',
          lastActiveRole: primaryRole,
        },
      });
      await this.audit.recordInTx(tx, {
        actorId: row.user_id,
        actorRole: primaryRole,
        entityType: 'User',
        entityId: row.user_id,
        action: 'user.activated',
        correlationId,
      });
    });

    return {
      activated: true,
      institutionalId: row.institutional_id,
      mfaRecommended: isMfaRequiredForRole(primaryRole) || primaryRole === 'INCHARGE' || primaryRole === 'FACULTY' || primaryRole === 'EXAM_CELL',
    };
  }

  async forgotPassword(
    identifier: string,
    clientIp: string,
    correlationId: string,
  ): Promise<{ accepted: true; message: string }> {
    await this.enforceRateLimit('forgot-password', identifier, clientIp, correlationId);

    const uniformResponse = {
      accepted: true as const,
      message:
        'If an active account matches that identifier, a single-use password reset link valid for 30 minutes has been sent.',
    };

    const lookup = await this.db.pool.query<LookupIdentityRow>(
      'SELECT * FROM public.auth_lookup_login_identity($1)',
      [identifier],
    );
    const user = lookup.rows[0];
    if (!user || !user.email || user.status === 'SUSPENDED' || user.status === 'DEACTIVATED' || user.status === 'INVITED') {
      return uniformResponse;
    }

    const rolesRes = await this.db.pool.query<RoleRow>(
      'SELECT role, scope_type, scope_id FROM public.auth_list_active_roles_for_user($1)',
      [user.user_id],
    );
    const role = user.last_active_role ?? rolesRes.rows[0]?.role ?? Role.STUDENT;

    const rawToken = this.crypto.generateToken(32);
    const tokenHash = this.crypto.sha256Hex(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + AUTH_POLICY.RESET_TTL_MINUTES * 60 * 1000);

    await this.db.withRls({ userId: user.user_id, activeRole: role }, async (tx) => {
      await tx.passwordResetToken.updateMany({
        where: { userId: user.user_id, usedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      });
      await tx.passwordResetToken.create({
        data: {
          userId: user.user_id,
          tokenHash,
          expiresAt,
        },
      });
      await this.audit.recordInTx(tx, {
        actorId: user.user_id,
        actorRole: role,
        entityType: 'PasswordResetToken',
        entityId: user.user_id,
        action: 'auth.password_reset_requested',
        correlationId,
      });
    });

    await this.mail.sendPasswordResetEmail({
      to: user.email,
      fullName: user.full_name,
      resetUrl: `${this.webOrigin()}/reset-password/${rawToken}`,
      expiresMinutes: AUTH_POLICY.RESET_TTL_MINUTES,
    });

    return uniformResponse;
  }

  async resetPassword(
    token: string,
    newPassword: string,
    correlationId: string,
  ): Promise<{ reset: true }> {
    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      throw new BadRequestException({ code: 'WEAK_PASSWORD', message: strength.reason });
    }

    const tokenHash = this.crypto.sha256Hex(token.trim());
    const lookup = await this.db.pool.query<ResetTokenRow>(
      'SELECT * FROM public.auth_resolve_reset_token($1)',
      [tokenHash],
    );
    const row = lookup.rows[0];
    const now = new Date();

    if (
      !row ||
      row.used_at !== null ||
      row.invalidated_at !== null ||
      row.expires_at.getTime() <= now.getTime()
    ) {
      throw new BadRequestException({
        code: 'RESET_TOKEN_INVALID',
        message: 'This password reset link is invalid or expired.',
      });
    }

    const rolesRes = await this.db.pool.query<RoleRow>(
      'SELECT role, scope_type, scope_id FROM public.auth_list_active_roles_for_user($1)',
      [row.user_id],
    );
    const role = rolesRes.rows[0]?.role ?? Role.STUDENT;
    const passwordHash = await this.crypto.hashPassword(newPassword);

    await this.db.withRls({ userId: row.user_id, activeRole: role }, async (tx) => {
      await tx.passwordResetToken.update({
        where: { id: row.token_id },
        data: { usedAt: now },
      });
      await tx.user.update({
        where: { id: row.user_id },
        data: {
          passwordHash,
          status: row.user_status === 'LOCKED' ? 'ACTIVE' : undefined,
          lockedUntil: null,
          failedLoginCount: 0,
          revokedBefore: now,
        },
      });
      await tx.authSession.updateMany({
        where: { userId: row.user_id, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'PASSWORD_RESET' },
      });
      await this.audit.recordInTx(tx, {
        actorId: row.user_id,
        actorRole: role,
        entityType: 'User',
        entityId: row.user_id,
        action: 'auth.password_reset_completed',
        reason: 'All sessions revoked after password reset',
        correlationId,
      });
    });

    return { reset: true };
  }

  async changePassword(
    auth: AuthContext,
    currentPassword: string,
    newPassword: string,
    correlationId: string,
  ): Promise<{ cookies: SessionCookieIssue; changed: true }> {
    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      throw new BadRequestException({ code: 'WEAK_PASSWORD', message: strength.reason });
    }

    const newRawToken = this.crypto.generateToken(32);
    const csrfToken = this.crypto.generateToken(24);
    const newTokenHash = this.crypto.sha256Hex(newRawToken);
    const now = new Date();

    await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: auth.userId },
        select: { passwordHash: true },
      });
      if (!user?.passwordHash || !(await this.crypto.verifyPassword(user.passwordHash, currentPassword))) {
        throw new UnauthorizedException({
          code: 'INVALID_CURRENT_PASSWORD',
          message: 'Current password did not match.',
        });
      }

      const newHash = await this.crypto.hashPassword(newPassword);
      await tx.user.update({
        where: { id: auth.userId },
        data: { passwordHash: newHash },
      });
      await tx.authSession.updateMany({
        where: { userId: auth.userId, id: { not: auth.sessionId }, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'PASSWORD_CHANGED' },
      });
      await tx.authSession.update({
        where: { id: auth.sessionId },
        data: { tokenHash: newTokenHash, lastSeenAt: now },
      });
      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'User',
        entityId: auth.userId,
        action: 'user.password_changed',
        correlationId,
      });
    });

    return { cookies: { rawSessionToken: newRawToken, csrfToken }, changed: true };
  }

  async requestStudentOtp(
    identifier: string,
    clientIp: string,
    correlationId: string,
  ): Promise<{ accepted: true; channelNote: string; message: string }> {
    await this.enforceRateLimit('student-otp-request', identifier, clientIp, correlationId);

    const response = {
      accepted: true as const,
      channelNote: 'Development delivery uses email/Mailpit only (SMS templates pending owner approval G-06).',
      message:
        'If an eligible active student account with an email address matches, a 6-digit code valid for 10 minutes has been sent.',
    };

    const lookup = await this.db.pool.query<LookupIdentityRow>(
      'SELECT * FROM public.auth_lookup_login_identity($1)',
      [identifier],
    );
    const user = lookup.rows[0];
    if (!user || !user.email || user.status !== 'ACTIVE') {
      return response;
    }

    const rolesRes = await this.db.pool.query<RoleRow>(
      'SELECT role, scope_type, scope_id FROM public.auth_list_active_roles_for_user($1)',
      [user.user_id],
    );
    if (!rolesRes.rows.some((r) => r.role === Role.STUDENT)) {
      return response;
    }

    const otpCode = this.crypto.generateNumericOtp();
    const codeHash = this.crypto.sha256Hex(otpCode);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + AUTH_POLICY.OTP_TTL_MINUTES * 60 * 1000);

    await this.db.withRls({ userId: user.user_id, activeRole: Role.STUDENT }, async (tx) => {
      await tx.otpChallenge.updateMany({
        where: { userId: user.user_id, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: now },
      });
      await tx.otpChallenge.create({
        data: {
          userId: user.user_id,
          codeHash,
          channel: 'EMAIL_MAILPIT',
          expiresAt,
        },
      });
      await this.audit.recordInTx(tx, {
        actorId: user.user_id,
        actorRole: Role.STUDENT,
        entityType: 'OtpChallenge',
        entityId: user.user_id,
        action: 'auth.otp_requested',
        newJson: { channel: 'EMAIL_MAILPIT' },
        correlationId,
      });
    });

    await this.mail.sendStudentOtpEmail({
      to: user.email,
      fullName: user.full_name,
      otpCode,
      expiresMinutes: AUTH_POLICY.OTP_TTL_MINUTES,
    });

    return response;
  }

  async verifyStudentOtp(
    identifier: string,
    code: string,
    clientSummary: string,
    clientIp: string,
    correlationId: string,
  ): Promise<{
    cookies: SessionCookieIssue;
    payload: {
      status: 'AUTHENTICATED';
      activeRole: Role;
      availableRoles: Role[];
      redirectTo: string;
    };
  }> {
    await this.enforceRateLimit('student-otp-verify', identifier, clientIp, correlationId);

    const lookup = await this.db.pool.query<LookupIdentityRow>(
      'SELECT * FROM public.auth_lookup_login_identity($1)',
      [identifier],
    );
    const user = lookup.rows[0];
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        code: 'INVALID_OTP',
        message: 'Invalid or expired one-time code.',
      });
    }

    const rolesRes = await this.db.pool.query<RoleRow>(
      'SELECT role, scope_type, scope_id FROM public.auth_list_active_roles_for_user($1)',
      [user.user_id],
    );
    const availableRoles: Role[] = [...new Set(rolesRes.rows.map((r: RoleRow) => r.role))];
    if (!availableRoles.includes(Role.STUDENT)) {
      throw new UnauthorizedException({
        code: 'INVALID_OTP',
        message: 'Invalid or expired one-time code.',
      });
    }

    const codeHash = this.crypto.sha256Hex(code.trim());
    const now = new Date();
    const rawSessionToken = this.crypto.generateToken(32);
    const csrfToken = this.crypto.generateToken(24);
    const sessionTokenHash = this.crypto.sha256Hex(rawSessionToken);

    await this.db.withRls({ userId: user.user_id, activeRole: Role.STUDENT }, async (tx) => {
      const challenge = await tx.otpChallenge.findFirst({
        where: { userId: user.user_id, consumedAt: null, invalidatedAt: null },
        orderBy: { createdAt: 'desc' },
      });

      if (!challenge || challenge.expiresAt.getTime() <= now.getTime()) {
        throw new UnauthorizedException({
          code: 'OTP_EXPIRED',
          message: 'One-time code is invalid or expired.',
        });
      }

      if (challenge.attempts >= AUTH_POLICY.OTP_MAX_ATTEMPTS) {
        await tx.otpChallenge.update({
          where: { id: challenge.id },
          data: { invalidatedAt: now },
        });
        throw new UnauthorizedException({
          code: 'OTP_MAX_ATTEMPTS',
          message: 'Maximum OTP attempts exceeded. Request a new code.',
        });
      }

      if (challenge.codeHash !== codeHash) {
        const nextAttempts = challenge.attempts + 1;
        await tx.otpChallenge.update({
          where: { id: challenge.id },
          data: {
            attempts: nextAttempts,
            invalidatedAt: nextAttempts >= AUTH_POLICY.OTP_MAX_ATTEMPTS ? now : null,
          },
        });
        await this.audit.recordInTx(tx, {
          actorId: user.user_id,
          actorRole: Role.STUDENT,
          entityType: 'OtpChallenge',
          entityId: challenge.id,
          action: 'auth.otp_failed',
          newJson: { attempts: nextAttempts },
          correlationId,
        });
        throw new UnauthorizedException({
          code: 'INVALID_OTP',
          message: 'Invalid or expired one-time code.',
        });
      }

      await tx.otpChallenge.update({
        where: { id: challenge.id },
        data: { consumedAt: now },
      });
      await tx.user.update({
        where: { id: user.user_id },
        data: { lastActiveRole: Role.STUDENT },
      });
      await tx.authSession.create({
        data: {
          userId: user.user_id,
          tokenHash: sessionTokenHash,
          activeRole: Role.STUDENT,
          clientSummary,
          mfaVerifiedAt: null,
          lastSeenAt: now,
          idleExpiresAt: new Date(
            now.getTime() + AUTH_POLICY.DEFAULT_SESSION_IDLE_MINUTES * 60 * 1000,
          ),
          absoluteExpiresAt: new Date(
            now.getTime() + AUTH_POLICY.SESSION_ABSOLUTE_HOURS * 60 * 60 * 1000,
          ),
        },
      });
      await this.audit.recordInTx(tx, {
        actorId: user.user_id,
        actorRole: Role.STUDENT,
        entityType: 'OtpChallenge',
        entityId: challenge.id,
        action: 'auth.otp_verified',
        correlationId,
      });
    });

    return {
      cookies: { rawSessionToken, csrfToken },
      payload: {
        status: 'AUTHENTICATED',
        activeRole: Role.STUDENT,
        availableRoles,
        redirectTo: '/student',
      },
    };
  }

  async listSessions(auth: AuthContext) {
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const rows = await tx.authSession.findMany({
        where: { userId: auth.userId, revokedAt: null },
        orderBy: { lastSeenAt: 'desc' },
        select: {
          id: true,
          activeRole: true,
          clientSummary: true,
          mfaVerifiedAt: true,
          lastSeenAt: true,
          idleExpiresAt: true,
          absoluteExpiresAt: true,
          createdAt: true,
        },
      });
      return rows.map((r) => ({ ...r, current: r.id === auth.sessionId }));
    });
  }

  async revokeSession(auth: AuthContext, sessionId: string, correlationId: string): Promise<void> {
    const now = new Date();
    await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      await tx.authSession.updateMany({
        where: { id: sessionId, userId: auth.userId, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'USER_REVOKED' },
      });
      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'AuthSession',
        entityId: sessionId,
        action: 'auth.session_revoked',
        correlationId,
      });
    });
  }

  async revokeOtherSessions(auth: AuthContext, correlationId: string): Promise<number> {
    const now = new Date();
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const result = await tx.authSession.updateMany({
        where: { userId: auth.userId, id: { not: auth.sessionId }, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'USER_REVOKED_OTHERS' },
      });
      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'AuthSession',
        entityId: auth.sessionId,
        action: 'auth.sessions_revoked_all',
        newJson: { revokedCount: result.count },
        correlationId,
      });
      return result.count;
    });
  }

  async logout(auth: AuthContext, correlationId: string): Promise<void> {
    const now = new Date();
    await this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      await tx.authSession.updateMany({
        where: { id: auth.sessionId, userId: auth.userId, revokedAt: null },
        data: { revokedAt: now, revokeReason: 'LOGOUT' },
      });
      await this.audit.recordInTx(tx, {
        actorId: auth.userId,
        actorRole: auth.activeRole,
        entityType: 'AuthSession',
        entityId: auth.sessionId,
        action: 'auth.logout',
        correlationId,
      });
    });
  }
}

import crypto from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Role, ScopeType } from '@attendpro/db';
import * as OTPAuth from 'otpauth';
import pg from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApiApp } from '../src/bootstrap.js';
import { MailService } from '../src/notifications/mail.service.js';
import { RateLimitService } from '../src/redis/rate-limit.service.js';
import { CryptoService } from '../src/security/crypto.service.js';

export function extractCookieValue(
  setCookies: string[] | string | undefined,
  name: string,
): string | null {
  const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  for (const cookieStr of list) {
    const match = new RegExp(`^${name}=([^;]+)`).exec(cookieStr);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export async function createM2TestHarness() {
  process.env.EMAIL_TRANSPORT = 'capture';
  process.env.RATE_LIMIT_PREFIX = `attendpro:m2-rl-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app: INestApplication = moduleRef.createNestApplication();
  configureApiApp(app);
  await app.init();

  const appUrl = process.env.DATABASE_URL!;
  const adminUrl = process.env.DATABASE_ADMIN_URL!;
  const appPool = new pg.Pool({ connectionString: appUrl });
  const adminPool = new pg.Pool({ connectionString: adminUrl });
  const mailService = app.get(MailService);
  const rateLimitService = app.get(RateLimitService);
  const cryptoService = app.get(CryptoService);

  // Ensure an active MAIN_ADMIN exists with known credentials + MFA
  const existsRes = await appPool.query<{ exists: boolean }>(
    'SELECT public.auth_main_admin_exists() AS exists',
  );
  let adminUserId = '';
  let adminEmail = 'm2-main-admin@attendpro.local';
  let adminTotpSecret = '';

  const existingAdmin = await adminPool.query<{ id: string; email: string | null }>(
    `SELECT u.id, u.email
     FROM public.users u
     JOIN public.role_assignments ra ON ra.user_id = u.id
     WHERE ra.role = 'MAIN_ADMIN' AND ra.revoked_at IS NULL AND u.status = 'ACTIVE'
     ORDER BY u.created_at ASC
     LIMIT 1`,
  );

  const provisioned = await cryptoService.createTotpProvisioning(
    existingAdmin.rows[0]?.email ?? adminEmail,
  );
  adminTotpSecret = provisioned.secretBase32;
  const pwHash = await cryptoService.hashPassword('MainAdmin!Secure2026');

  if (existsRes.rows[0]?.exists && existingAdmin.rows[0]) {
    adminUserId = existingAdmin.rows[0].id;
    adminEmail = existingAdmin.rows[0].email ?? adminEmail;
    await adminPool.query(
      'UPDATE public.users SET password_hash = $1, mfa_secret_enc = $2, mfa_enabled = true WHERE id = $3',
      [pwHash, provisioned.encryptedSecret, adminUserId],
    );
  } else {
    const uid = crypto.randomUUID();
    adminUserId = uid;
    await adminPool.query(
      `INSERT INTO public.users (id, institutional_id, full_name, email, password_hash, mfa_enabled, mfa_secret_enc, status)
       VALUES ($1, $2, 'M2 Test Admin', $3, $4, true, $5, 'ACTIVE')`,
      [uid, `M2-ADM-${uid.slice(0, 6)}`, adminEmail, pwHash, provisioned.encryptedSecret],
    );
    await adminPool.query(
      `INSERT INTO public.role_assignments (user_id, role, scope_type, scope_id, reason, granted_by_id)
       VALUES ($1, 'MAIN_ADMIN', 'INSTITUTION', NULL, 'M2 integration bootstrap', $1)`,
      [uid],
    );
  }

  function totpFor(secret: string): string {
    return new OTPAuth.TOTP({
      issuer: 'AttendPro',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secret),
    }).generate();
  }

  async function loginAs(params: {
    identifier: string;
    password: string;
    totpSecret?: string;
  }): Promise<{ agent: request.Agent; csrf: string; activeRole: Role }> {
    const agent = request.agent(app.getHttpServer());
    const loginRes = await agent
      .post('/api/v1/auth/login')
      .send({ identifier: params.identifier, password: params.password });
    if (loginRes.status !== 200) {
      throw new Error(`Login failed (${loginRes.status}): ${JSON.stringify(loginRes.body)}`);
    }
    let csrf = extractCookieValue(loginRes.headers['set-cookie'], 'attendpro_csrf')!;
    let activeRole = (loginRes.body.activeRole as Role) || 'STUDENT';

    if (loginRes.body.status === 'MFA_REQUIRED') {
      if (!params.totpSecret) {
        throw new Error('MFA_REQUIRED but no totpSecret provided');
      }
      const mfaRes = await agent
        .post('/api/v1/auth/mfa/verify')
        .set('x-csrf-token', csrf)
        .send({ code: totpFor(params.totpSecret) });
      if (mfaRes.status !== 200) {
        throw new Error(`MFA verify failed (${mfaRes.status}): ${JSON.stringify(mfaRes.body)}`);
      }
      csrf = extractCookieValue(mfaRes.headers['set-cookie'], 'attendpro_csrf') || csrf;
      activeRole = mfaRes.body.activeRole as Role;
    }

    return { agent, csrf, activeRole };
  }

  async function loginAdmin() {
    return loginAs({
      identifier: adminEmail,
      password: 'MainAdmin!Secure2026',
      totpSecret: adminTotpSecret,
    });
  }

  async function createActiveUser(opts: {
    institutionalId: string;
    fullName: string;
    email: string;
    role: Role;
    scopeType: ScopeType;
    scopeId?: string | null;
    extraRoles?: Array<{ role: Role; scopeType: ScopeType; scopeId?: string | null }>;
  }): Promise<{
    userId: string;
    email: string;
    password: string;
    totpSecret: string;
    assignmentIds: string[];
  }> {
    const uid = crypto.randomUUID();
    const password = 'UserPass!Strong2026';
    const hash = await cryptoService.hashPassword(password);
    const prov = await cryptoService.createTotpProvisioning(opts.email);

    await adminPool.query(
      `INSERT INTO public.users (id, institutional_id, full_name, email, password_hash, mfa_enabled, mfa_secret_enc, status)
       VALUES ($1, $2, $3, $4, $5, true, $6, 'ACTIVE')`,
      [uid, opts.institutionalId, opts.fullName, opts.email, hash, prov.encryptedSecret],
    );

    const assignmentIds: string[] = [];
    const roles = [{ role: opts.role, scopeType: opts.scopeType, scopeId: opts.scopeId ?? null }, ...(opts.extraRoles ?? [])];
    for (const r of roles) {
      const raRes = await adminPool.query<{ id: string }>(
        `INSERT INTO public.role_assignments (user_id, role, scope_type, scope_id, reason, granted_by_id)
         VALUES ($1, $2, $3, $4, 'M2 test fixture grant', $5)
         RETURNING id`,
        [uid, r.role, r.scopeType, r.scopeId ?? null, adminUserId],
      );
      assignmentIds.push(raRes.rows[0]!.id);
    }

    return {
      userId: uid,
      email: opts.email,
      password,
      totpSecret: prov.secretBase32,
      assignmentIds,
    };
  }

  async function switchRole(
    session: { agent: request.Agent; csrf: string },
    role: Role,
  ): Promise<{ agent: request.Agent; csrf: string; activeRole: Role }> {
    const res = await session.agent
      .post('/api/v1/auth/role-switch')
      .set('x-csrf-token', session.csrf)
      .send({ role });
    if (res.status !== 200) {
      throw new Error(`Role switch to ${role} failed (${res.status}): ${JSON.stringify(res.body)}`);
    }
    const nextCsrf = extractCookieValue(res.headers['set-cookie'], 'attendpro_csrf') || session.csrf;
    return { agent: session.agent, csrf: nextCsrf, activeRole: role };
  }

  async function runAsRls<T>(userId: string, activeRole: Role, sqlFn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT pg_catalog.set_config('app.user_id', $1, true), pg_catalog.set_config('app.active_role', $2, true)`,
        [userId, activeRole],
      );
      const out = await sqlFn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    app,
    appUrl,
    adminUrl,
    appPool,
    adminPool,
    mailService,
    rateLimitService,
    cryptoService,
    adminUserId,
    adminEmail,
    loginAs,
    loginAdmin,
    createActiveUser,
    switchRole,
    runAsRls,
    async teardown() {
      await rateLimitService.clearTestBuckets(process.env.RATE_LIMIT_PREFIX);
      await appPool.end();
      await adminPool.end();
      await app.close();
    },
  };
}

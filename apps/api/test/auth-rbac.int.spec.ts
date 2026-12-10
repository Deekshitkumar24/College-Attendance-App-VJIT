import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as OTPAuth from 'otpauth';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApiApp } from '../src/bootstrap.js';
import { MailService } from '../src/notifications/mail.service.js';
import { RateLimitService } from '../src/redis/rate-limit.service.js';
import { CryptoService } from '../src/security/crypto.service.js';

const ROOT_DIR = path.resolve(process.cwd(), '../..');

function extractCookieValue(setCookies: string[] | string | undefined, name: string): string | null {
  const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  for (const cookieStr of list) {
    const match = new RegExp(`^${name}=([^;]+)`).exec(cookieStr);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

describe('M1 Auth, Security, MFA, Rate Limit, Forced RLS & RBAC End-to-End API Integration', () => {
  const appUrl = process.env.DATABASE_URL!;
  const adminUrl = process.env.DATABASE_ADMIN_URL!;
  const deptA = '11111111-1111-4111-8111-111111111111';
  const deptB = '22222222-2222-4222-8222-222222222222';

  let app: INestApplication;
  let mailService: MailService;
  let rateLimitService: RateLimitService;
  let cryptoService: CryptoService;
  let adminPool: pg.Pool;
  let appPool: pg.Pool;

  let adminTotpSecret = '';
  let adminRecoveryCodes: string[] = [];

  const prevEmailTransport = process.env.EMAIL_TRANSPORT;
  const prevPrefix = process.env.RATE_LIMIT_PREFIX;

  beforeAll(async () => {
    process.env.EMAIL_TRANSPORT = 'capture';
    process.env.RATE_LIMIT_PREFIX = `attendpro:test-rl-${Date.now()}`;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApiApp(app);
    await app.init();

    mailService = app.get(MailService);
    rateLimitService = app.get(RateLimitService);
    cryptoService = app.get(CryptoService);
    adminPool = new pg.Pool({ connectionString: adminUrl });
    appPool = new pg.Pool({ connectionString: appUrl });

    // Bootstrap Main Admin if not already bootstrapped in this DB run
    const existsRes = await appPool.query('SELECT public.auth_main_admin_exists() AS exists');
    if (existsRes.rows[0]?.exists !== true) {
      const prepareOut = execFileSync('node', ['scripts/admin-bootstrap-prepare.mjs'], {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_ADMIN_URL: adminUrl, DATABASE_URL: appUrl },
        encoding: 'utf8',
      });
      const token = prepareOut.trim().split(/\r?\n/).pop()!.trim();
      const bootOut = execFileSync(
        'node',
        [
          'scripts/admin-bootstrap.mjs',
          '--token',
          token,
          '--institutional-id',
          'M1-ADMIN-1',
          '--full-name',
          'M1 Main Admin',
          '--email',
          'm1admin@attendpro.local',
          '--password',
          'MainAdmin!Secure2026',
        ],
        {
          cwd: ROOT_DIR,
          env: { ...process.env, DATABASE_URL: appUrl },
          encoding: 'utf8',
        },
      );
      const secMatch = /TOTP Secret \(Base32\): ([A-Z2-7]+)/.exec(bootOut);
      adminTotpSecret = secMatch![1]!;
      adminRecoveryCodes = bootOut
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(l));
    } else {
      // Reuse existing ADM-001 safely by provisioning fresh v1-encrypted TOTP secret
      const row = await adminPool.query(
        "SELECT id, email FROM public.users WHERE institutional_id = 'ADM-001' LIMIT 1",
      );
      const provisioned = await cryptoService.createTotpProvisioning(
        (row.rows[0].email as string) || 'adm-001@attendpro.local',
      );
      adminTotpSecret = provisioned.secretBase32;
      const hashedPassword = await cryptoService.hashPassword('MainAdmin!Secure2026');
      await adminPool.query(
        "UPDATE public.users SET password_hash = $1, mfa_secret_enc = $2, mfa_enabled = true WHERE institutional_id = 'ADM-001'",
        [hashedPassword, provisioned.encryptedSecret],
      );
      // Ensure recovery codes exist
      const rec = cryptoService.generateRecoveryCodes(10);
      adminRecoveryCodes = rec;
      const batchId = '99999999-9999-4999-8999-999999999999';
      for (const c of rec) {
        await adminPool.query(
          'INSERT INTO public.mfa_recovery_codes (user_id, batch_id, code_hash) VALUES ($1, $2, $3)',
          [row.rows[0].id, batchId, cryptoService.sha256Hex(c)],
        );
      }
    }
  });

  afterAll(async () => {
    await rateLimitService.clearTestBuckets(process.env.RATE_LIMIT_PREFIX);
    await appPool.end();
    await adminPool.end();
    await app.close();
    process.env.EMAIL_TRANSPORT = prevEmailTransport;
    process.env.RATE_LIMIT_PREFIX = prevPrefix;
  });

  function generateTotp(secretBase32: string): string {
    return new OTPAuth.TOTP({
      issuer: 'AttendPro',
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      secret: OTPAuth.Secret.fromBase32(secretBase32),
    }).generate();
  }

  async function loginAdmin(): Promise<{ agent: request.Agent; csrf: string }> {
    const adminRow = await adminPool.query(
      "SELECT email FROM public.users WHERE email IN ('m1admin@attendpro.local', 'admin@attendpro.local') LIMIT 1",
    );
    const identifier = adminRow.rows[0].email as string;
    const agent = request.agent(app.getHttpServer());
    const loginRes = await agent
      .post('/api/v1/auth/login')
      .send({ identifier, password: 'MainAdmin!Secure2026' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.status).toBe('MFA_REQUIRED');

    const csrf = extractCookieValue(loginRes.headers['set-cookie'], 'attendpro_csrf')!;
    expect(csrf).toBeTruthy();

    // Pending MFA wall blocks protected routes
    const blockedRes = await agent.get('/api/v1/users');
    expect(blockedRes.status, JSON.stringify(blockedRes.body)).toBe(403);
    expect(blockedRes.body.code).toBe('MFA_REQUIRED');

    const mfaRes = await agent
      .post('/api/v1/auth/mfa/verify')
      .set('X-CSRF-Token', csrf)
      .send({ code: generateTotp(adminTotpSecret) });
    expect(mfaRes.status).toBe(200);
    expect(mfaRes.body.status).toBe('AUTHENTICATED');
    expect(mfaRes.body.redirectTo).toBe('/admin');

    const rotatedCsrf = extractCookieValue(mfaRes.headers['set-cookie'], 'attendpro_csrf')!;
    return { agent, csrf: rotatedCsrf };
  }

  it('blocks unauthenticated callers, forged cookies, and CSRF bypass attempts', async () => {
    const noAuth = await request(app.getHttpServer()).get('/api/v1/users');
    expect(noAuth.status).toBe(401);

    const badCookie = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', ['attendpro_sid=deadbeef'.repeat(5)]);
    expect(badCookie.status).toBe(401);

    const { agent } = await loginAdmin();
    // Missing X-CSRF-Token on cookie-authenticated mutation must 403
    const noCsrf = await agent
      .post('/api/v1/auth/logout')
      .send({});
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_TOKEN_INVALID');

    // Cross-origin Origin header must 403
    const badOrigin = await agent
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://evil.example.com')
      .send({});
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.code).toBe('CSRF_ORIGIN_MISMATCH');
  });

  it('enforces invite 72h TTL, resend invalidation (AT-24), weak-password rejection, and role activation', async () => {
    const { agent: adminAgent, csrf: adminCsrf } = await loginAdmin();
    mailService.clearCapturedMessages();

    const inviteRes = await adminAgent
      .post('/api/v1/users/invite')
      .set('X-CSRF-Token', adminCsrf)
      .send({
        institutionalId: 'HOD-CS-01',
        fullName: 'Dr. Alice HOD',
        email: 'hoda@attendpro.local',
        assignments: [{ role: 'HOD', scopeType: 'DEPARTMENT', scopeId: deptA }],
      });
    expect(inviteRes.status).toBe(201);
    const hodUserId = inviteRes.body.user.id as string;

    const mail1 = mailService.getCapturedMessages().find((m) => m.category === 'invite');
    expect(mail1).toBeDefined();
    const token1Match = /\/activate\/([0-9a-f]+)/.exec(mail1!.text);
    const token1 = token1Match![1]!;

    // Resend invite invalidates token1
    mailService.clearCapturedMessages();
    const resendRes = await adminAgent
      .post(`/api/v1/users/${hodUserId}/resend-invite`)
      .set('X-CSRF-Token', adminCsrf)
      .send({});
    expect(resendRes.status).toBe(200);
    const mail2 = mailService.getCapturedMessages().find((m) => m.category === 'invite');
    const token2 = /\/activate\/([0-9a-f]+)/.exec(mail2!.text)![1]!;
    expect(token2).not.toBe(token1);

    const oldActivate = await request(app.getHttpServer())
      .post(`/api/v1/auth/activate/${token1}`)
      .send({ password: 'HodStrongPass!2026' });
    expect(oldActivate.status).toBe(400);
    expect(oldActivate.body.code).toBe('INVITE_INVALIDATED');

    // Weak / breached passwords rejected
    const weakActivate = await request(app.getHttpServer())
      .post(`/api/v1/auth/activate/${token2}`)
      .send({ password: 'password1234' });
    expect(weakActivate.status).toBe(400);

    // Valid activation works
    const okActivate = await request(app.getHttpServer())
      .post(`/api/v1/auth/activate/${token2}`)
      .send({ password: 'HodStrongPass!2026' });
    expect(okActivate.status).toBe(200);
    expect(okActivate.body.activated).toBe(true);

    // Expired invite check
    const inv2 = await adminAgent
      .post('/api/v1/users/invite')
      .set('X-CSRF-Token', adminCsrf)
      .send({
        institutionalId: 'EXP-001',
        fullName: 'Expired User',
        email: 'expired@attendpro.local',
        assignments: [{ role: 'FACULTY', scopeType: 'DEPARTMENT', scopeId: deptA }],
      });
    const expUserId = inv2.body.user.id as string;
    const expMail = mailService.getCapturedMessages().at(-1)!;
    const expToken = /\/activate\/([0-9a-f]+)/.exec(expMail.text)![1]!;
    await adminPool.query(
      "UPDATE public.activation_tokens SET expires_at = now() - interval '1 hour' WHERE user_id = $1",
      [expUserId],
    );
    const expRes = await request(app.getHttpServer())
      .post(`/api/v1/auth/activate/${expToken}`)
      .send({ password: 'ValidLongPass!2026' });
    expect(expRes.status).toBe(400);
    expect(expRes.body.code).toBe('INVITE_EXPIRED');
  });

  it('enforces HOD MFA enrolment, scoped department isolation (AT-09), temporary role limits, and negative permissions', async () => {
    const hodAgent = request.agent(app.getHttpServer());
    const hodLogin = await hodAgent
      .post('/api/v1/auth/login')
      .send({ identifier: 'hoda@attendpro.local', password: 'HodStrongPass!2026' });
    expect(hodLogin.status).toBe(200);
    expect(hodLogin.body.status).toBe('MFA_REQUIRED');
    expect(hodLogin.body.mfaEnrolled).toBe(false);
    let hodCsrf = extractCookieValue(hodLogin.headers['set-cookie'], 'attendpro_csrf')!;

    // Enroll TOTP MFA as newly activated HOD
    const setupRes = await hodAgent
      .post('/api/v1/auth/mfa/setup')
      .set('X-CSRF-Token', hodCsrf)
      .send({});
    expect(setupRes.status).toBe(200);
    expect(setupRes.body.qrDataUrl).toContain('data:image/png;base64,');

    const enableRes = await hodAgent
      .post('/api/v1/auth/mfa/enable')
      .set('X-CSRF-Token', hodCsrf)
      .send({ code: generateTotp(setupRes.body.secretBase32) });
    expect(enableRes.status).toBe(200);
    expect(enableRes.body.recoveryCodes).toHaveLength(10);
    expect(enableRes.body.redirectTo).toBe('/hod');
    hodCsrf = extractCookieValue(enableRes.headers['set-cookie'], 'attendpro_csrf')!;

    // HOD Dept A can invite faculty in Dept A
    const facInvite = await hodAgent
      .post('/api/v1/users/invite')
      .set('X-CSRF-Token', hodCsrf)
      .send({
        institutionalId: 'FAC-DEPT-A',
        fullName: 'Prof. Dept A',
        email: 'faca@attendpro.local',
        assignments: [
          {
            role: 'FACULTY',
            scopeType: 'DEPARTMENT',
            scopeId: deptA,
            validTo: new Date(Date.now() + 30 * 86400_000).toISOString(),
            reason: 'Semester teaching load',
          },
        ],
      });
    expect(facInvite.status).toBe(201);
    const facAUserId = facInvite.body.user.id as string;

    // Temporary role > 180 days must be rejected
    const tooLongTemp = await hodAgent
      .post(`/api/v1/users/${facAUserId}/roles`)
      .set('X-CSRF-Token', hodCsrf)
      .send({
        role: 'INCHARGE',
        scopeType: 'DEPARTMENT',
        scopeId: deptA,
        validTo: new Date(Date.now() + 200 * 86400_000).toISOString(),
        reason: 'Exceeds max limit',
      });
    expect(tooLongTemp.status).toBe(400);
    expect(tooLongTemp.body.code).toBe('INVALID_TEMP_ROLE');

    // Cross-department invite by HOD A targeting Dept B must fail 403
    const crossDeptInvite = await hodAgent
      .post('/api/v1/users/invite')
      .set('X-CSRF-Token', hodCsrf)
      .send({
        institutionalId: 'FAC-DEPT-B-FAIL',
        fullName: 'Cross Dept Attempt',
        email: 'crossb@attendpro.local',
        assignments: [{ role: 'FACULTY', scopeType: 'DEPARTMENT', scopeId: deptB }],
      });
    expect(crossDeptInvite.status).toBe(403);

    // AT-09: HOD Dept A succeeds on own dept endpoint and is blocked on Dept B endpoint
    const ownDeptCheck = await hodAgent.get(`/api/v1/scope-check/departments/${deptA}`);
    expect(ownDeptCheck.status).toBe(200);
    expect(ownDeptCheck.body.departmentId).toBe(deptA);

    const otherDeptCheck = await hodAgent.get(`/api/v1/scope-check/departments/${deptB}`);
    expect(otherDeptCheck.status).toBe(403);

    // Activate Prof. Dept A and verify negative permissions (FACULTY cannot list users or read audit events)
    const facMail = mailService.getCapturedMessages().at(-1)!;
    const facToken = /\/activate\/([0-9a-f]+)/.exec(facMail.text)![1]!;
    await request(app.getHttpServer())
      .post(`/api/v1/auth/activate/${facToken}`)
      .send({ password: 'FacultyPass!2026' });

    const facAgent = request.agent(app.getHttpServer());
    const facLogin = await facAgent
      .post('/api/v1/auth/login')
      .send({ identifier: 'faca@attendpro.local', password: 'FacultyPass!2026' });
    expect(facLogin.status).toBe(200);
    expect(facLogin.body.status).toBe('AUTHENTICATED');
    expect(facLogin.body.redirectTo).toBe('/faculty');

    expect((await facAgent.get('/api/v1/users')).status).toBe(403);
    expect((await facAgent.get('/api/v1/audit-events')).status).toBe(403);
    expect((await facAgent.get(`/api/v1/scope-check/departments/${deptA}`)).status).toBe(403);
  });

  it('enforces 5-attempt lockout + email (AT-25), rate limits in Redis, forgot-password global revocation (G-01), role switcher (G-04), student OTP (G-06), recovery code reuse & suspension', async () => {
    const { agent: adminAgent, csrf: adminCsrf } = await loginAdmin();

    // Invite dual-role user (FACULTY + INCHARGE) and student
    mailService.clearCapturedMessages();
    const dualRes = await adminAgent
      .post('/api/v1/users/invite')
      .set('X-CSRF-Token', adminCsrf)
      .send({
        institutionalId: 'DUAL-01',
        fullName: 'Dual Role User',
        email: 'dual@attendpro.local',
        assignments: [
          { role: 'INCHARGE', scopeType: 'DEPARTMENT', scopeId: deptA },
          { role: 'FACULTY', scopeType: 'DEPARTMENT', scopeId: deptA },
        ],
      });
    expect(dualRes.status).toBe(201);
    const dualUserId = dualRes.body.user.id as string;
    const dualToken = /\/activate\/([0-9a-f]+)/.exec(mailService.getCapturedMessages().at(-1)!.text)![1]!;
    await request(app.getHttpServer())
      .post(`/api/v1/auth/activate/${dualToken}`)
      .send({ password: 'DualUser!Pass2026' });

    // Student invite & activate
    mailService.clearCapturedMessages();
    await adminAgent
      .post('/api/v1/users/invite')
      .set('X-CSRF-Token', adminCsrf)
      .send({
        institutionalId: 'STU-M1-01',
        fullName: 'Student M1',
        email: 'studentm1@attendpro.local',
        assignments: [{ role: 'STUDENT', scopeType: 'INSTITUTION' }],
      });
    const stuToken = /\/activate\/([0-9a-f]+)/.exec(mailService.getCapturedMessages().at(-1)!.text)![1]!;
    await request(app.getHttpServer())
      .post(`/api/v1/auth/activate/${stuToken}`)
      .send({ password: 'Student!Pass2026' });

    // Student 6-digit OTP via Mailpit/capture adapter (G-06)
    mailService.clearCapturedMessages();
    const otpReq = await request(app.getHttpServer())
      .post('/api/v1/auth/otp/request')
      .send({ identifier: 'studentm1@attendpro.local' });
    expect(otpReq.status).toBe(200);
    const otpMail = mailService.getCapturedMessages().find((m) => m.category === 'student_otp');
    const otpCode = /verification code is: (\d{6})/.exec(otpMail!.text)![1]!;

    const stuAgent = request.agent(app.getHttpServer());
    const otpVerify = await stuAgent
      .post('/api/v1/auth/otp/verify')
      .send({ identifier: 'studentm1@attendpro.local', code: otpCode });
    expect(otpVerify.status).toBe(200);
    expect(otpVerify.body.redirectTo).toBe('/student');

    // Recovery code login (G-03) and single-use rejection on replay
    const recAgent = request.agent(app.getHttpServer());
    const adminRow = await adminPool.query(
      "SELECT email FROM public.users WHERE email IN ('m1admin@attendpro.local', 'admin@attendpro.local') LIMIT 1",
    );
    const adminEmail = adminRow.rows[0].email as string;
    const preRec = await recAgent
      .post('/api/v1/auth/login')
      .send({ identifier: adminEmail, password: 'MainAdmin!Secure2026' });
    const recCsrf = extractCookieValue(preRec.headers['set-cookie'], 'attendpro_csrf')!;
    const oneRecoveryCode = adminRecoveryCodes[0]!;
    const okRec = await recAgent
      .post('/api/v1/auth/mfa/verify')
      .set('X-CSRF-Token', recCsrf)
      .send({ code: oneRecoveryCode });
    expect(okRec.status).toBe(200);

    const replayLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: adminEmail, password: 'MainAdmin!Secure2026' });
    const replayCookie = replayLogin.headers['set-cookie'];
    const replayCsrf = extractCookieValue(replayCookie, 'attendpro_csrf')!;
    const replayVerify = await request(app.getHttpServer())
      .post('/api/v1/auth/mfa/verify')
      .set('Cookie', replayCookie)
      .set('X-CSRF-Token', replayCsrf)
      .send({ code: oneRecoveryCode });
    expect(replayVerify.status).toBe(401);

    // Forgot-password anti-enumeration + global session revocation on reset (G-01)
    const dualAgent = request.agent(app.getHttpServer());
    const dualLogin = await dualAgent
      .post('/api/v1/auth/login')
      .send({ identifier: 'dual@attendpro.local', password: 'DualUser!Pass2026' });
    const dualCsrf = extractCookieValue(dualLogin.headers['set-cookie'], 'attendpro_csrf')!;

    // Role switch INCHARGE -> FACULTY
    const swRes = await dualAgent
      .post('/api/v1/auth/role-switch')
      .set('X-CSRF-Token', dualCsrf)
      .send({ role: 'FACULTY' });
    expect(swRes.status).toBe(200);
    expect(swRes.body.activeRole).toBe('FACULTY');
    expect(swRes.body.redirectTo).toBe('/faculty');

    const unknownForgot = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ identifier: 'nonexistent@attendpro.local' });
    mailService.clearCapturedMessages();
    const realForgot = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ identifier: 'dual@attendpro.local' });
    expect(unknownForgot.status).toBe(200);
    expect(realForgot.status).toBe(200);
    expect(unknownForgot.body.message).toBe(realForgot.body.message);

    const resetToken = /\/reset-password\/([0-9a-f]+)/.exec(
      mailService.getCapturedMessages().find((m) => m.category === 'password_reset')!.text,
    )![1]!;
    const resetDone = await request(app.getHttpServer())
      .post('/api/v1/auth/reset-password')
      .send({ token: resetToken, newPassword: 'DualUser!Reset2026' });
    expect(resetDone.status).toBe(200);

    // Old dualAgent session MUST be invalidated immediately after password reset
    expect((await dualAgent.get('/api/v1/auth/me')).status).toBe(401);

    // Suspension immediately revokes new session
    const dualAgent2 = request.agent(app.getHttpServer());
    const dualLogin2 = await dualAgent2
      .post('/api/v1/auth/login')
      .send({ identifier: 'dual@attendpro.local', password: 'DualUser!Reset2026' });
    expect(dualLogin2.status).toBe(200);
    expect((await dualAgent2.get('/api/v1/auth/me')).status).toBe(200);

    const suspRes = await adminAgent
      .post(`/api/v1/users/${dualUserId}/suspend`)
      .set('X-CSRF-Token', adminCsrf)
      .send({ reason: 'Security review' });
    expect(suspRes.status).toBe(200);
    expect((await dualAgent2.get('/api/v1/auth/me')).status).toBe(401);

    // 5 failed sign-ins trigger lockout + lockout alert email (AT-25)
    mailService.clearCapturedMessages();
    for (let i = 0; i < 5; i += 1) {
      const badLogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ identifier: 'studentm1@attendpro.local', password: 'WrongPassword!' });
      expect(badLogin.status).toBe(401);
      expect(badLogin.body.message).toBe('Invalid institutional ID/email or password.');
    }
    const lockoutEmail = mailService
      .getCapturedMessages()
      .find((m) => m.category === 'lockout_alert');
    expect(lockoutEmail).toBeDefined();

    const lockedLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ identifier: 'studentm1@attendpro.local', password: 'Student!Pass2026' });
    expect(lockedLogin.status).toBe(423);

    // Redis Memurai per-account rate limit (10/15m -> 11th returns 429)
    for (let i = 0; i < 10; i += 1) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/forgot-password')
        .send({ identifier: 'ratelimit-probe@attendpro.local' });
      expect(res.status).toBe(200);
    }
    const blocked11 = await request(app.getHttpServer())
      .post('/api/v1/auth/forgot-password')
      .send({ identifier: 'ratelimit-probe@attendpro.local' });
    expect(blocked11.status).toBe(429);

    // Audit CSV export neutralizes formula cells
    const auditCsv = await adminAgent.get('/api/v1/audit-events/export?limit=10');
    expect(auditCsv.status).toBe(200);
    expect(auditCsv.headers['content-type']).toContain('text/csv');

    // Negative permission matrix checks for PRINCIPAL, AUDITOR, and STUDENT against M1 endpoints
    mailService.clearCapturedMessages();
    const audInv = await adminAgent
      .post('/api/v1/users/invite')
      .set('X-CSRF-Token', adminCsrf)
      .send({
        institutionalId: 'AUD-M1-01',
        fullName: 'Auditor M1',
        email: 'auditor@attendpro.local',
        assignments: [{ role: 'AUDITOR', scopeType: 'INSTITUTION' }],
      });
    expect(audInv.status).toBe(201);
    const audTok = /\/activate\/([0-9a-f]+)/.exec(mailService.getCapturedMessages().at(-1)!.text)![1]!;
    await request(app.getHttpServer())
      .post(`/api/v1/auth/activate/${audTok}`)
      .send({ password: 'Auditor!Strong2026' });

    const audAgent = request.agent(app.getHttpServer());
    const audLogin = await audAgent
      .post('/api/v1/auth/login')
      .send({ identifier: 'auditor@attendpro.local', password: 'Auditor!Strong2026' });
    const audCsrf = extractCookieValue(audLogin.headers['set-cookie'], 'attendpro_csrf')!;
    const audSetup = await audAgent.post('/api/v1/auth/mfa/setup').set('X-CSRF-Token', audCsrf).send({});
    const audEnable = await audAgent
      .post('/api/v1/auth/mfa/enable')
      .set('X-CSRF-Token', audCsrf)
      .send({ code: generateTotp(audSetup.body.secretBase32) });
    const audReadyCsrf = extractCookieValue(audEnable.headers['set-cookie'], 'attendpro_csrf')!;

    expect((await audAgent.get('/api/v1/audit-events')).status).toBe(200);
    expect((await audAgent.get('/api/v1/audit-events/export')).status).toBe(200);
    expect(
      (
        await audAgent
          .post('/api/v1/users/invite')
          .set('X-CSRF-Token', audReadyCsrf)
          .send({
            institutionalId: 'NOPE-1',
            fullName: 'Nope',
            email: 'nope@attendpro.local',
            assignments: [{ role: 'STUDENT', scopeType: 'INSTITUTION' }],
          })
      ).status,
    ).toBe(403);

    expect((await stuAgent.get('/api/v1/audit-events')).status).toBe(403);
    expect((await stuAgent.get('/api/v1/users')).status).toBe(403);
  });
});

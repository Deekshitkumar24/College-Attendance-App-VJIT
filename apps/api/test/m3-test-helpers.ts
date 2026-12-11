import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Role } from '@attendpro/db';
import * as OTPAuth from 'otpauth';
import pg from 'pg';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApiApp } from '../src/bootstrap.js';
import {
  MALWARE_SCANNER_PORT,
  type MalwareScanOutcome,
  type MalwareScannerPort,
} from '../src/imports/malware-scanner.port.js';
import {
  XLS_CONVERTER_PORT,
  XlsConverterUnavailableError,
  type XlsConversionResult,
  type XlsConverterPort,
} from '../src/imports/xls-converter.port.js';
import { MailService } from '../src/notifications/mail.service.js';
import { RateLimitService } from '../src/redis/rate-limit.service.js';
import { CryptoService } from '../src/security/crypto.service.js';
import { LocalStorageAdapter } from '../src/storage/local-storage.adapter.js';
import { STORAGE_PORT } from '../src/storage/storage.port.js';

export class ControllableTestScanner implements MalwareScannerPort {
  public nextOutcome: MalwareScanOutcome = {
    status: 'SCAN_UNAVAILABLE',
    engine: 'test-scanner',
    errorCode: 'SCANNER_NOT_CONFIGURED_Q07',
    detail: 'Fail-closed default in test.',
  };

  driverName(): string {
    return 'controllable-test-scanner';
  }

  async scanBuffer(): Promise<MalwareScanOutcome> {
    return this.nextOutcome;
  }
}

export class ControllableTestXlsConverter implements XlsConverterPort {
  public available = false;
  public customResult: Buffer | null = null;

  isAvailable(): boolean {
    return this.available;
  }

  async convertXlsToXlsx(): Promise<XlsConversionResult> {
    if (!this.available || !this.customResult) {
      throw new XlsConverterUnavailableError(
        'Test LibreOffice converter unavailable (501 XLS_CONVERTER_UNAVAILABLE).',
      );
    }
    const sha256 = crypto.createHash('sha256').update(this.customResult).digest('hex');
    return { xlsxBuffer: this.customResult, sha256 };
  }
}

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

export async function createM3TestHarness() {
  process.env.EMAIL_TRANSPORT = 'capture';
  process.env.RATE_LIMIT_PREFIX = `attendpro:m3-rl-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;

  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'attendpro-m3-int-store-'));
  const storage = new LocalStorageAdapter(storageDir);
  const scanner = new ControllableTestScanner();
  const xlsConverter = new ControllableTestXlsConverter();

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(STORAGE_PORT)
    .useValue(storage)
    .overrideProvider(MALWARE_SCANNER_PORT)
    .useValue(scanner)
    .overrideProvider(XLS_CONVERTER_PORT)
    .useValue(xlsConverter)
    .compile();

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

  const existingAdmin = await adminPool.query<{ id: string; email: string | null }>(
    `SELECT u.id, u.email
     FROM public.users u
     JOIN public.role_assignments ra ON ra.user_id = u.id
     WHERE ra.role = 'MAIN_ADMIN' AND ra.revoked_at IS NULL AND u.status = 'ACTIVE'
     ORDER BY u.created_at ASC
     LIMIT 1`,
  );

  let adminUserId = '';
  let adminEmail = 'm3-main-admin@attendpro.local';
  const provisioned = await cryptoService.createTotpProvisioning(
    existingAdmin.rows[0]?.email ?? adminEmail,
  );
  const adminTotpSecret = provisioned.secretBase32;
  const pwHash = await cryptoService.hashPassword('MainAdmin!Secure2026');

  if (existingAdmin.rows[0]) {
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
       VALUES ($1, $2, 'M3 Test Admin', $3, $4, true, $5, 'ACTIVE')`,
      [uid, `M3-ADM-${uid.slice(0, 6)}`, adminEmail, pwHash, provisioned.encryptedSecret],
    );
    await adminPool.query(
      `INSERT INTO public.role_assignments (user_id, role, scope_type, scope_id, reason, granted_by_id)
       VALUES ($1, 'MAIN_ADMIN', 'INSTITUTION', NULL, 'M3 test bootstrap', $1)`,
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
        throw new Error('MFA_REQUIRED without totpSecret');
      }
      const mfaRes = await agent
        .post('/api/v1/auth/mfa/verify')
        .set('X-CSRF-Token', csrf)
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

  async function seedUser(params: {
    idPrefix: string;
    role: Role;
    scopeType: 'INSTITUTION' | 'DEPARTMENT' | 'SECTION' | 'SELF';
    scopeId: string | null;
    requireMfa?: boolean;
  }) {
    const id = crypto.randomUUID();
    const email = `${params.idPrefix}-${id.slice(0, 6)}@attendpro.local`;
    const instId = `${params.idPrefix.toUpperCase()}-${id.slice(0, 6)}`;
    const pass = 'UserPass!Secure2026';
    const hash = await cryptoService.hashPassword(pass);
    const mfa = params.requireMfa ? await cryptoService.createTotpProvisioning(email) : null;

    await adminPool.query(
      `INSERT INTO public.users (id, institutional_id, full_name, email, password_hash, mfa_enabled, mfa_secret_enc, status, last_active_role)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE', $8)`,
      [
        id,
        instId,
        `${params.idPrefix} Test User`,
        email,
        hash,
        Boolean(mfa),
        mfa ? mfa.encryptedSecret : null,
        params.role,
      ],
    );
    await adminPool.query(
      `INSERT INTO public.role_assignments (user_id, role, scope_type, scope_id, reason, granted_by_id)
       VALUES ($1, $2, $3, $4, 'M3 test fixture', $5)`,
      [id, params.role, params.scopeType, params.scopeId, adminUserId],
    );

    return {
      userId: id,
      email,
      password: pass,
      totpSecret: mfa?.secretBase32,
      login: () => loginAs({ identifier: email, password: pass, totpSecret: mfa?.secretBase32 }),
    };
  }

  return {
    app,
    appPool,
    adminPool,
    mailService,
    rateLimitService,
    cryptoService,
    storage,
    storageDir,
    scanner,
    xlsConverter,
    adminUserId,
    loginAdmin,
    seedUser,
    teardown: async () => {
      await app.close();
      await appPool.end();
      await adminPool.end();
      await fs.rm(storageDir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}


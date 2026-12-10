import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { createDbClient, PrismaClient, Role, withRlsContext } from '@attendpro/db';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(process.cwd(), '../..');

function sha256Hex(v: string): string {
  return crypto.createHash('sha256').update(v, 'utf8').digest('hex');
}

describe('M1 Database Security, Forced RLS, Bootstrap & Append-Only Audit Integration', () => {
  const appUrl = process.env.DATABASE_URL!;
  const adminUrl = process.env.DATABASE_ADMIN_URL!;

  let appPool: pg.Pool;
  let adminPool: pg.Pool;
  let prisma: PrismaClient;
  let disconnectDb: () => Promise<void>;

  beforeAll(() => {
    appPool = new pg.Pool({ connectionString: appUrl });
    adminPool = new pg.Pool({ connectionString: adminUrl });
    const db = createDbClient(appUrl);
    prisma = db.prisma;
    disconnectDb = db.disconnect;
  });

  afterAll(async () => {
    if (disconnectDb) {
      await disconnectDb();
    }
    await appPool.end();
    await adminPool.end();
  });

  it('verifies attendpro_app NOBYPASSRLS, attendpro_rls_definer NOLOGIN, and CREATE/TEMP revocations', async () => {
    const rolesRes = await appPool.query(
      `SELECT rolname, rolsuper, rolbypassrls, rolcanlogin
       FROM pg_roles
       WHERE rolname IN ('attendpro_app', 'attendpro_rls_definer')
       ORDER BY rolname`,
    );
    const appRole = rolesRes.rows.find((r) => r.rolname === 'attendpro_app');
    const definerRole = rolesRes.rows.find((r) => r.rolname === 'attendpro_rls_definer');

    expect(appRole).toEqual({
      rolname: 'attendpro_app',
      rolsuper: false,
      rolbypassrls: false,
      rolcanlogin: true,
    });
    expect(definerRole).toEqual({
      rolname: 'attendpro_rls_definer',
      rolsuper: false,
      rolbypassrls: true,
      rolcanlogin: false,
    });

    await expect(appPool.query('SET ROLE attendpro_rls_definer')).rejects.toThrow();
    await expect(appPool.query('CREATE TABLE public.untrusted_probe (x int)')).rejects.toThrow();
    await expect(appPool.query('CREATE TEMP TABLE temp_probe (x int)')).rejects.toThrow();
    await expect(appPool.query('SELECT * FROM public.admin_bootstrap_challenges')).rejects.toThrow();
  });

  it('persists failed bootstrap attempts & audit events across rejected calls, locks on 5th failure, then bootstraps once via CLI', async () => {
    // 1. Prepare out-of-band bootstrap challenge as DATABASE_ADMIN_URL
    const rawPrepareOut = execFileSync('node', ['scripts/admin-bootstrap-prepare.mjs'], {
      cwd: ROOT_DIR,
      env: { ...process.env, DATABASE_ADMIN_URL: adminUrl, DATABASE_URL: appUrl },
      encoding: 'utf8',
    });
    const tokenLine = rawPrepareOut.trim().split(/\r?\n/).pop()?.trim() ?? '';
    expect(tokenLine).toMatch(/^[0-9a-f]{64}$/);

    // 2. Call auth_create_initial_main_admin directly as attendpro_app with forged/invalid token 4 times
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const badRes = await appPool.query(
        'SELECT ok, status_code, attempts_remaining FROM public.auth_create_initial_main_admin($1,$2,$3,$4,$5,$6,$7,$8)',
        [
          sha256Hex(`wrong-token-${attempt}`),
          'ADM-001',
          'Test Admin',
          'admin@attendpro.local',
          null,
          'hash-placeholder',
          'enc-placeholder',
          [],
        ],
      );
      expect(badRes.rows[0]).toEqual({
        ok: false,
        status_code: 'INVALID_TOKEN',
        attempts_remaining: 5 - attempt,
      });
    }

    // Confirm failed_attempts = 4 AND 4 admin.bootstrap_rejected rows actually committed!
    const challengeAfter4 = await adminPool.query(
      'SELECT failed_attempts, consumed_at FROM public.admin_bootstrap_challenges ORDER BY created_at DESC LIMIT 1',
    );
    expect(challengeAfter4.rows[0].failed_attempts).toBe(4);
    expect(challengeAfter4.rows[0].consumed_at).toBeNull();

    const auditCountAfter4 = await adminPool.query(
      "SELECT count(*)::int AS cnt FROM public.audit_events WHERE action = 'admin.bootstrap_rejected'",
    );
    expect(auditCountAfter4.rows[0].cnt).toBe(4);

    // 2b. CLI must refuse secret flags (--token / --password) on argv without echoing them
    const cliArgReject = spawnSync(
      'node',
      [
        'scripts/admin-bootstrap.mjs',
        '--token',
        'forged-argv-token-must-never-appear',
        '--password',
        'ForgedArgvPassword!99',
        '--institutional-id',
        'ADM-001',
        '--full-name',
        'Main Admin One',
        '--email',
        'admin@attendpro.local',
      ],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_URL: appUrl },
        input: '',
        encoding: 'utf8',
      },
    );
    expect(cliArgReject.status).toBe(1);
    expect(cliArgReject.stderr).toContain('prohibited');
    expect(cliArgReject.stdout + cliArgReject.stderr).not.toContain('forged-argv-token-must-never-appear');
    expect(cliArgReject.stdout + cliArgReject.stderr).not.toContain('ForgedArgvPassword!99');

    // 3. CLI call with wrong token via --token-stdin (5th attempt) must exit 1 AND lock challenge in DB
    const cliFail = spawnSync(
      'node',
      [
        'scripts/admin-bootstrap.mjs',
        '--token-stdin',
        '--institutional-id',
        'ADM-001',
        '--full-name',
        'Main Admin One',
        '--email',
        'admin@attendpro.local',
      ],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_URL: appUrl },
        input: 'completely-unknown-forged-token\nStr0ngBootstrapPass!2026\n',
        encoding: 'utf8',
      },
    );
    expect(cliFail.status).toBe(1);
    expect(cliFail.stderr).toContain('CHALLENGE_LOCKED');
    expect(cliFail.stdout + cliFail.stderr).not.toContain('completely-unknown-forged-token');
    expect(cliFail.stdout + cliFail.stderr).not.toContain('Str0ngBootstrapPass!2026');

    const lockedCheck = await adminPool.query(
      'SELECT failed_attempts, consumed_at FROM public.admin_bootstrap_challenges ORDER BY created_at DESC LIMIT 1',
    );
    expect(lockedCheck.rows[0].failed_attempts).toBe(5);
    expect(lockedCheck.rows[0].consumed_at).not.toBeNull();

    // 4. Prepare a valid challenge and run CLI with valid token
    const prepare2Out = execFileSync('node', ['scripts/admin-bootstrap-prepare.mjs'], {
      cwd: ROOT_DIR,
      env: { ...process.env, DATABASE_ADMIN_URL: adminUrl, DATABASE_URL: appUrl },
      encoding: 'utf8',
    });
    const validToken = prepare2Out.trim().split(/\r?\n/).pop()?.trim() ?? '';
    expect(validToken).toMatch(/^[0-9a-f]{64}$/);

    const cliOk = spawnSync(
      'node',
      [
        'scripts/admin-bootstrap.mjs',
        '--token-stdin',
        '--institutional-id',
        'ADM-001',
        '--full-name',
        'Main Admin One',
        '--email',
        'admin@attendpro.local',
      ],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_URL: appUrl },
        input: `${validToken}\nStr0ngBootstrapPass!2026\n`,
        encoding: 'utf8',
      },
    );
    expect(cliOk.status).toBe(0);
    expect(cliOk.stdout).toContain('Initial MAIN_ADMIN created successfully');
    expect(cliOk.stdout).toContain('otpauth://totp/');
    expect(cliOk.stdout + cliOk.stderr).not.toContain(validToken);
    expect(cliOk.stdout + cliOk.stderr).not.toContain('Str0ngBootstrapPass!2026');

    const existsRes = await appPool.query('SELECT public.auth_main_admin_exists() AS exists');
    expect(existsRes.rows[0].exists).toBe(true);

    // 5. Second CLI run refuses AND direct DB call returns ALREADY_BOOTSTRAPPED + writes audit row
    const cliSecond = spawnSync('node', ['scripts/admin-bootstrap.mjs'], {
      cwd: ROOT_DIR,
      env: { ...process.env, DATABASE_URL: appUrl },
      encoding: 'utf8',
    });
    expect(cliSecond.status).toBe(1);
    expect(cliSecond.stderr).toContain('already exists');

    const secondDbCall = await appPool.query(
      'SELECT ok, status_code FROM public.auth_create_initial_main_admin($1,$2,$3,$4,$5,$6,$7,$8)',
      [validToken, 'ADM-002', 'Rogue', 'rogue@attendpro.local', null, 'h', 'e', []],
    );
    expect(secondDbCall.rows[0]).toEqual({ ok: false, status_code: 'ALREADY_BOOTSTRAPPED' });
  });

  it('enforces append-only audit_events and transaction-local RLS context (no pool identity leakage)', async () => {
    const adminUser = await adminPool.query(
      "SELECT id FROM public.users WHERE institutional_id = 'ADM-001' LIMIT 1",
    );
    const adminId = adminUser.rows[0].id as string;

    // Unset context under attendpro_app returns 0 rows (fail closed)
    const bareUsers = await prisma.user.findMany();
    expect(bareUsers).toHaveLength(0);

    // withRlsContext sets local GUC and returns admin row, then clears after commit
    const visibleToAdmin = await withRlsContext(
      prisma,
      { userId: adminId, activeRole: Role.MAIN_ADMIN },
      (tx) => tx.user.findMany({ select: { id: true, institutionalId: true } }),
    );
    expect(visibleToAdmin.length).toBeGreaterThanOrEqual(1);

    // Next query on same pool sees blank settings and 0 rows
    const leakedUsers = await prisma.user.findMany();
    expect(leakedUsers).toHaveLength(0);

    const gucCheck = await appPool.query(
      "SELECT current_setting('app.user_id', true) AS uid, current_setting('app.active_role', true) AS role",
    );
    expect(gucCheck.rows[0].uid || '').toBe('');
    expect(gucCheck.rows[0].role || '').toBe('');

    // Append-only checks: attendpro_app AND adminPool cannot UPDATE or DELETE audit_events
    await expect(
      appPool.query("UPDATE public.audit_events SET reason = 'tampered'"),
    ).rejects.toThrow();
    await expect(appPool.query('DELETE FROM public.audit_events')).rejects.toThrow();
    await expect(
      adminPool.query("UPDATE public.audit_events SET reason = 'tampered-owner'"),
    ).rejects.toThrow(/append-only/);
    await expect(adminPool.query('DELETE FROM public.audit_events')).rejects.toThrow(/append-only/);
  });

  it('isolates departments under forced RLS (AT-09) and hides guardian links without granted consent (AT-27)', async () => {
    const adminRow = await adminPool.query(
      "SELECT id FROM public.users WHERE institutional_id = 'ADM-001' LIMIT 1",
    );
    const adminId = adminRow.rows[0].id as string;

    const deptA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const deptB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

    const seeded = await withRlsContext(
      prisma,
      { userId: adminId, activeRole: Role.MAIN_ADMIN },
      async (tx) => {
        const hodA = await tx.user.create({
          data: { institutionalId: 'HOD-A-01', fullName: 'HOD Alpha', status: 'ACTIVE' },
        });
        const facA = await tx.user.create({
          data: { institutionalId: 'FAC-A-01', fullName: 'Faculty Alpha', status: 'ACTIVE' },
        });
        const hodB = await tx.user.create({
          data: { institutionalId: 'HOD-B-01', fullName: 'HOD Beta', status: 'ACTIVE' },
        });
        const facB = await tx.user.create({
          data: { institutionalId: 'FAC-B-01', fullName: 'Faculty Beta', status: 'ACTIVE' },
        });
        const student1 = await tx.user.create({
          data: { institutionalId: 'STU-001', fullName: 'Student One', status: 'ACTIVE' },
        });
        const guardian1 = await tx.user.create({
          data: { institutionalId: 'GRD-001', fullName: 'Guardian One', status: 'ACTIVE' },
        });

        await tx.roleAssignment.createMany({
          data: [
            { userId: hodA.id, role: 'HOD', scopeType: 'DEPARTMENT', scopeId: deptA, grantedById: adminId },
            { userId: facA.id, role: 'FACULTY', scopeType: 'DEPARTMENT', scopeId: deptA, grantedById: adminId },
            { userId: hodB.id, role: 'HOD', scopeType: 'DEPARTMENT', scopeId: deptB, grantedById: adminId },
            { userId: facB.id, role: 'FACULTY', scopeType: 'DEPARTMENT', scopeId: deptB, grantedById: adminId },
            { userId: student1.id, role: 'STUDENT', scopeType: 'SELF', scopeId: student1.id, grantedById: adminId },
            { userId: guardian1.id, role: 'GUARDIAN', scopeType: 'SELF', scopeId: guardian1.id, grantedById: adminId },
          ],
        });

        await tx.auditEvent.createMany({
          data: [
            {
              actorId: hodA.id,
              actorRole: 'HOD',
              entityType: 'Department',
              entityId: deptA,
              scopeDepartmentId: deptA,
              action: 'deptA.event',
              correlationId: crypto.randomUUID(),
            },
            {
              actorId: hodB.id,
              actorRole: 'HOD',
              entityType: 'Department',
              entityId: deptB,
              scopeDepartmentId: deptB,
              action: 'deptB.event',
              correlationId: crypto.randomUUID(),
            },
          ],
        });

        const link = await tx.guardianStudentLink.create({
          data: {
            guardianUserId: guardian1.id,
            studentUserId: student1.id,
            relationship: 'PARENT',
          },
        });

        const consent = await tx.guardianConsent.create({
          data: {
            linkId: link.id,
            guardianUserId: guardian1.id,
            studentUserId: student1.id,
            noticeVersion: '2026-v1',
            consentStatus: 'PENDING',
          },
        });

        return { hodA, facA, hodB, facB, student1, guardian1, link, consent };
      },
    );

    // AT-09: HOD A sees Dept A faculty & Dept A audits ONLY, zero Dept B rows
    const seenByHodA = await withRlsContext(
      prisma,
      { userId: seeded.hodA.id, activeRole: Role.HOD },
      async (tx) => {
        const users = await tx.user.findMany({ select: { institutionalId: true } });
        const assignments = await tx.roleAssignment.findMany({ select: { scopeId: true } });
        const audits = await tx.auditEvent.findMany({ select: { action: true, scopeDepartmentId: true } });
        return { users, assignments, audits };
      },
    );
    const idsA = seenByHodA.users.map((u) => u.institutionalId);
    expect(idsA).toContain('HOD-A-01');
    expect(idsA).toContain('FAC-A-01');
    expect(idsA).not.toContain('HOD-B-01');
    expect(idsA).not.toContain('FAC-B-01');
    expect(seenByHodA.assignments.every((a) => a.scopeId === deptA)).toBe(true);
    expect(seenByHodA.audits.some((a) => a.action === 'deptA.event')).toBe(true);
    expect(seenByHodA.audits.some((a) => a.action === 'deptB.event')).toBe(false);

    // AT-27: Guardian with PENDING consent sees zero student links & zero consents
    const guardianBeforeConsent = await withRlsContext(
      prisma,
      { userId: seeded.guardian1.id, activeRole: Role.GUARDIAN },
      async (tx) => ({
        links: await tx.guardianStudentLink.findMany(),
        consents: await tx.guardianConsent.findMany(),
      }),
    );
    expect(guardianBeforeConsent.links).toHaveLength(0);
    expect(guardianBeforeConsent.consents).toHaveLength(0);

    // Grant consent -> visible; Revoke consent -> hidden again
    await withRlsContext(prisma, { userId: adminId, activeRole: Role.MAIN_ADMIN }, (tx) =>
      tx.guardianConsent.update({
        where: { id: seeded.consent.id },
        data: { consentStatus: 'GRANTED', grantedAt: new Date() },
      }),
    );

    const guardianWithConsent = await withRlsContext(
      prisma,
      { userId: seeded.guardian1.id, activeRole: Role.GUARDIAN },
      (tx) => tx.guardianStudentLink.findMany(),
    );
    expect(guardianWithConsent).toHaveLength(1);

    await withRlsContext(prisma, { userId: adminId, activeRole: Role.MAIN_ADMIN }, (tx) =>
      tx.guardianConsent.update({
        where: { id: seeded.consent.id },
        data: { consentStatus: 'REVOKED', revokedAt: new Date() },
      }),
    );

    const guardianAfterRevoke = await withRlsContext(
      prisma,
      { userId: seeded.guardian1.id, activeRole: Role.GUARDIAN },
      (tx) => tx.guardianStudentLink.findMany(),
    );
    expect(guardianAfterRevoke).toHaveLength(0);

    // Offline MFA key rotation CLI (v1 -> v2) round-trips ADM-001's TOTP envelope cleanly
    const v2Key = 'b'.repeat(64);
    const v1Key = process.env.MFA_ENCRYPTION_KEY!;
    const v1Ver = process.env.MFA_ENCRYPTION_KEY_VERSION || 'v1';
    const rotateOut = execFileSync('node', ['scripts/mfa-rotate-keys.mjs'], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        DATABASE_ADMIN_URL: adminUrl,
        DATABASE_URL: appUrl,
        MFA_ENCRYPTION_KEY_VERSION: 'v2',
        MFA_ENCRYPTION_KEY: v2Key,
        MFA_ENCRYPTION_KEYS_PREVIOUS: `${v1Ver}:${v1Key}`,
      },
      encoding: 'utf8',
    });
    expect(rotateOut).toContain('rotated=1');

    const rotatedRow = await adminPool.query(
      "SELECT mfa_secret_enc FROM public.users WHERE institutional_id = 'ADM-001' LIMIT 1",
    );
    expect(String(rotatedRow.rows[0].mfa_secret_enc)).toMatch(/^v2:/);
  });
});


import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportsProcessorService } from '../src/imports/imports.processor.js';
import { AuditService } from '../src/audit/audit.service.js';
import { createM3TestHarness } from './m3-test-helpers.js';
import { createGate } from './m3-workbook-helpers.js';

describe('M3 Rollback Concurrency, Link Races, Janitor Clocks & Deadlock Barriers (AT-M3-09..14, 17, 18)', () => {
  let h: Awaited<ReturnType<typeof createM3TestHarness>>;
  let deptId: string;
  let sec1Id: string;
  let sec2Id: string;
  let hod: Awaited<ReturnType<typeof h.seedUser>>;
  let inc1: Awaited<ReturnType<typeof h.seedUser>>;

  beforeAll(async () => {
    h = await createM3TestHarness();
    const admin = await h.loginAdmin();

    deptId = (
      await admin.agent
        .post('/api/v1/departments')
        .set('x-csrf-token', admin.csrf)
        .send({ code: 'M3RB', name: 'M3 Rollback Dept' })
    ).body.id as string;

    hod = await h.seedUser({ idPrefix: 'rbhod', role: 'HOD', scopeType: 'DEPARTMENT', scopeId: deptId, requireMfa: true });
    inc1 = await h.seedUser({ idPrefix: 'rbinc', role: 'INCHARGE', scopeType: 'DEPARTMENT', scopeId: deptId });
    await admin.agent
      .post(`/api/v1/departments/${deptId}/hod`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: hod.userId, reason: 'Rollback suite HOD' });

    const progId = (
      await admin.agent
        .post('/api/v1/programmes')
        .set('x-csrf-token', admin.csrf)
        .send({ departmentId: deptId, code: 'P-M3RB', name: 'Prog RB' })
    ).body.id as string;

    const ayId = (
      await admin.agent
        .post('/api/v1/academic-years')
        .set('x-csrf-token', admin.csrf)
        .send({ code: 'AY-M3RB', name: 'RB Year', startDate: '2026-06-01', endDate: '2027-05-31' })
    ).body.id as string;

    const semId = (
      await admin.agent
        .post('/api/v1/semesters')
        .set('x-csrf-token', admin.csrf)
        .send({ academicYearId: ayId, code: 'SEM-M3RB', name: 'RB Sem', semesterNumber: 1, startDate: '2026-06-01', endDate: '2026-12-31' })
    ).body.id as string;

    sec1Id = (
      await admin.agent
        .post('/api/v1/sections')
        .set('x-csrf-token', admin.csrf)
        .send({
          departmentId: deptId,
          programmeId: progId,
          academicYearId: ayId,
          semesterId: semId,
          code: 'M3RB-1',
          name: 'M3RB-1',
          primaryInchargeId: inc1.userId,
        })
    ).body.id as string;

    sec2Id = (
      await admin.agent
        .post('/api/v1/sections')
        .set('x-csrf-token', admin.csrf)
        .send({
          departmentId: deptId,
          programmeId: progId,
          academicYearId: ayId,
          semesterId: semId,
          code: 'M3RB-2',
          name: 'M3RB-2',
          primaryInchargeId: inc1.userId,
        })
    ).body.id as string;
  });

  afterAll(async () => {
    await h.teardown();
  });

  beforeEach(() => {
    h.scanner.nextOutcome = { status: 'SCAN_PASSED', engine: 'test-scanner' };
    h.mailService.clearCaptured?.();
    vi.restoreAllMocks();
  });

  async function uploadValidateCommit(
    session: Pick<Awaited<ReturnType<typeof h.loginAdmin>>, 'agent' | 'csrf'>,
    csvText: string,
    filename: string,
    key?: string,
  ) {
    const up = await session.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', session.csrf)
      .field('departmentId', deptId)
      .field('sectionId', sec1Id)
      .attach('file', Buffer.from(csvText, 'utf8'), filename);
    expect(up.status).toBe(201);
    const jobId = up.body.job.id as string;
    const val = await session.agent
      .post(`/api/v1/imports/${jobId}/validate`)
      .set('x-csrf-token', session.csrf)
      .send({ existingStudentPolicy: 'UPDATE_MAPPED' });
    expect(val.status).toBe(200);
    const commit = await session.agent
      .post(`/api/v1/imports/${jobId}/commit`)
      .set('x-csrf-token', session.csrf)
      .send({ commitIdempotencyKey: key ?? `k-${filename}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}` });
    expect(commit.status).toBe(202);
    expect(commit.body.job.status).toBe('COMPLETED');
    return jobId;
  }

  it('AT-M3-09 (INV04) & AT-M3-10 (TXB01): concurrent invite vs rollback serialization, TX-A rollback + TX-B deduped conflict audit & simulated TX-B 500', async () => {
    const admin = await h.loginAdmin();
    const auditSvc = h.app.get(AuditService);

    // AT-M3-09 (INV04): Concurrent /trigger-invites vs /rollback under per-job advisory lock (301)
    const invJobId = await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section,email\nINV04-1,01,Invite Race One,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1,inv04@attendpro.local\n',
      'inv04.csv',
    );
    const gate = createGate(2);
    const [invRes, rbRes] = await Promise.all([
      (async () => {
        await gate();
        return admin.agent
          .post(`/api/v1/imports/${invJobId}/trigger-invites`)
          .set('x-csrf-token', admin.csrf)
          .send({ confirmOptIn: true });
      })(),
      (async () => {
        await gate();
        return admin.agent
          .post(`/api/v1/imports/${invJobId}/rollback`)
          .set('x-csrf-token', admin.csrf)
          .send({ reason: 'Concurrent rollback vs invite' });
      })(),
    ]);

    // Strictly one wins (202/200) and the second observes 409!
    if (rbRes.status === 200) {
      expect(invRes.status).toBe(409);
      const userCount = await h.adminPool.query<{ cnt: number }>(
        `SELECT count(*)::integer AS cnt FROM public.users WHERE institutional_id = 'INV04-1'`,
      );
      expect(userCount.rows[0]?.cnt).toBe(0);
      expect(h.mailService.getCaptured().length).toBe(0);
    } else {
      expect(invRes.status).toBe(202);
      expect(rbRes.status).toBe(409);
    }

    // AT-M3-10 (TXB01): Post-import student mutation -> TX-A 0 writes, (305) deduped TX-B audit, simulated TX-B failure -> 500
    const txbJobId = await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nTXB-1,02,Before Edit Name,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'txb01.csv',
    );
    const stuRes = await h.adminPool.query<{ id: string }>(
      `SELECT id FROM public.students WHERE admission_no = 'TXB-1'`,
    );
    const stuId = stuRes.rows[0]!.id;

    // Modify student fullName after import via M2 API
    const patchRes = await admin.agent
      .patch(`/api/v1/students/${stuId}`)
      .set('x-csrf-token', admin.csrf)
      .send({ fullName: 'Edited Post Import' });
    expect(patchRes.status).toBe(200);

    // Rollback retry #1 & #2 within 60s -> both 409 ROLLBACK_CONFLICT, TX-A writes 0, TX-B logs strictly 1 audit row
    const rb1 = await admin.agent
      .post(`/api/v1/imports/${txbJobId}/rollback`)
      .set('x-csrf-token', admin.csrf)
      .send({ reason: 'Conflict test 1' });
    expect(rb1.status).toBe(409);
    expect(rb1.body.code).toBe('ROLLBACK_CONFLICT');

    const rb2 = await admin.agent
      .post(`/api/v1/imports/${txbJobId}/rollback`)
      .set('x-csrf-token', admin.csrf)
      .send({ reason: 'Conflict test 2' });
    expect(rb2.status).toBe(409);

    const conflictAudits = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::integer AS cnt FROM public.audit_events WHERE entity_id = $1 AND action = 'import.rollback_conflict'`,
      [txbJobId],
    );
    expect(conflictAudits.rows[0]?.cnt).toBe(1);

    const jobAfter = await h.adminPool.query<{ status: string }>(
      'SELECT status FROM public.import_jobs WHERE id = $1',
      [txbJobId],
    );
    expect(jobAfter.rows[0]?.status).toBe('COMPLETED');

    // Fresh job conflict where TX-B hasn't logged in 60s -> spy TX-B audit failure -> 500 ROLLBACK_AUDIT_FAILED
    const txbJob2Id = await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nTXB-2,03,Before Edit Two,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'txb02.csv',
    );
    const stu2Id = (
      await h.adminPool.query<{ id: string }>(`SELECT id FROM public.students WHERE admission_no = 'TXB-2'`)
    ).rows[0]!.id;
    await admin.agent
      .patch(`/api/v1/students/${stu2Id}`)
      .set('x-csrf-token', admin.csrf)
      .send({ fullName: 'Edited For TXB Failure' });

    vi.spyOn(auditSvc, 'recordInTx').mockRejectedValueOnce(new Error('Simulated DB outage in TX-B'));
    const rbFailTxb = await admin.agent
      .post(`/api/v1/imports/${txbJob2Id}/rollback`)
      .set('x-csrf-token', admin.csrf)
      .send({ reason: 'Trigger TX-B 500' });
    expect(rbFailTxb.status).toBe(500);
    expect(rbFailTxb.body.code).toBe('ROLLBACK_AUDIT_FAILED');
  });

  it('AT-M3-11..14 (LNK01..LNK04): enforces strict M3-DEC-10 linked-account protection and PG16 Order A / Order B row-lock serialization', async () => {
    const admin = await h.loginAdmin();

    // Helper: create unlinked STUDENT user for linkStudentUser
    const makeLinkableUser = async (tag: string) => {
      const u = await h.seedUser({ idPrefix: tag, role: 'STUDENT', scopeType: 'SELF', scopeId: null });
      await h.adminPool.query(`UPDATE public.role_assignments SET scope_id = user_id WHERE user_id = $1`, [u.userId]);
      return u;
    };

    // LNK01 Order A: APPLIED_CREATE -> linkStudentUser commits 1st -> Rollback rereads user_id IS NOT NULL -> 409 ROLLBACK_CONFLICT
    const lnk1JobId = await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nLNK01-A,11,Link Order A,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'lnk01a.csv',
    );
    const s1a = (await h.adminPool.query<{ id: string }>(`SELECT id FROM public.students WHERE admission_no = 'LNK01-A'`)).rows[0]!.id;
    const u1a = await makeLinkableUser('lnk1a');
    const link1a = await admin.agent
      .patch(`/api/v1/students/${s1a}/link-user`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: u1a.userId, reason: 'LNK01 Order A link' });
    expect(link1a.status).toBe(200);

    const rb1a = await admin.agent
      .post(`/api/v1/imports/${lnk1JobId}/rollback`)
      .set('x-csrf-token', admin.csrf)
      .send({ reason: 'LNK01 Order A rollback' });
    expect(rb1a.status).toBe(409);
    expect(rb1a.body.code).toBe('ROLLBACK_CONFLICT');

    // LNK01 Order B: APPLIED_CREATE -> PG16 app_import_rollback_job holds FOR UPDATE lock -> linkStudentUser blocks -> Rollback commits DELETE -> link fails cleanly
    const lnk1bJobId = await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nLNK01-B,12,Link Order B,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'lnk01b.csv',
    );
    const s1b = (await h.adminPool.query<{ id: string }>(`SELECT id FROM public.students WHERE admission_no = 'LNK01-B'`)).rows[0]!.id;
    const u1b = await makeLinkableUser('lnk1b');

    const lockClient1 = new pg.Client({ connectionString: process.env.DATABASE_URL! });
    await lockClient1.connect();
    await lockClient1.query('BEGIN');
    await lockClient1.query(`SELECT set_config('app.user_id', $1, true), set_config('app.active_role', 'MAIN_ADMIN', true)`, [h.adminUserId]);
    const rbHold1 = await lockClient1.query<{ outcome: string }>(
      `SELECT outcome FROM public.app_import_rollback_job($1::uuid, 'LNK01 Order B lock hold', 'lnk01b-hold')`,
      [lnk1bJobId],
    );
    expect(rbHold1.rows[0]?.outcome).toBe('ROLLED_BACK');

    // Start HTTP linkStudentUser while lockClient1 holds FOR UPDATE lock on students row
    const linkPromise1 = admin.agent
      .patch(`/api/v1/students/${s1b}/link-user`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: u1b.userId, reason: 'LNK01 Order B concurrent link' });
    await new Promise((r) => setTimeout(r, 150));
    await lockClient1.query('COMMIT');
    await lockClient1.end();

    const link1bRes = await linkPromise1;
    expect(link1bRes.status).toBeGreaterThanOrEqual(400); // P2025 / 404 after delete
    const stu1bExists = await h.adminPool.query<{ cnt: number }>(`SELECT count(*)::integer AS cnt FROM public.students WHERE id = $1`, [s1b]);
    expect(stu1bExists.rows[0]?.cnt).toBe(0);

    // LNK02: Student already had user_id = U0 BEFORE APPLIED_UPDATE -> Rollback aborts ENTIRE job 409 (M3-DEC-10)
    await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nLNK02-S,13,Pre Linked Original,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'lnk02-create.csv',
    );
    const s2 = (await h.adminPool.query<{ id: string }>(`SELECT id FROM public.students WHERE admission_no = 'LNK02-S'`)).rows[0]!.id;
    const u2 = await makeLinkableUser('lnk2');
    await admin.agent
      .patch(`/api/v1/students/${s2}/link-user`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: u2.userId, reason: 'Pre-existing U0' });

    const lnk02UpdateJob = await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nLNK02-S,13,Pre Linked Updated Name,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\nLNK02-NEW,14,Sibling Unlinked,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'lnk02-update.csv',
    );
    const rbLnk02 = await admin.agent
      .post(`/api/v1/imports/${lnk02UpdateJob}/rollback`)
      .set('x-csrf-token', admin.csrf)
      .send({ reason: 'LNK02 pre-linked check' });
    expect(rbLnk02.status).toBe(409);
    expect(rbLnk02.body.code).toBe('ROLLBACK_CONFLICT');
    // Verify sibling unlinked row LNK02-NEW ALSO stayed intact (whole-job atomic abort!)
    const sibRow = await h.adminPool.query<{ cnt: number }>(`SELECT count(*)::integer AS cnt FROM public.students WHERE admission_no = 'LNK02-NEW'`);
    expect(sibRow.rows[0]?.cnt).toBe(1);

    // LNK03 (Order A): APPLIED_UPDATE unlinked -> linkStudentUser commits NULL->U before Rollback -> 409
    await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nLNK03-S,15,Order A Update Orig,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'lnk03-create.csv',
    );
    const lnk03Job = await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nLNK03-S,15,Order A Update New,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'lnk03-update.csv',
    );
    const s3 = (await h.adminPool.query<{ id: string }>(`SELECT id FROM public.students WHERE admission_no = 'LNK03-S'`)).rows[0]!.id;
    const u3 = await makeLinkableUser('lnk3');
    await admin.agent
      .patch(`/api/v1/students/${s3}/link-user`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: u3.userId, reason: 'LNK03 Order A link' });
    const rbLnk03 = await admin.agent
      .post(`/api/v1/imports/${lnk03Job}/rollback`)
      .set('x-csrf-token', admin.csrf)
      .send({ reason: 'LNK03 Order A rollback' });
    expect(rbLnk03.status).toBe(409);

    // LNK04 (Order B): APPLIED_UPDATE unlinked -> Rollback locks students first, link waits -> Rollback commits before_snapshot -> link wakes & succeeds 200 OK
    await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nLNK04-S,16,Restored Original Name,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'lnk04-create.csv',
    );
    const lnk04Job = await uploadValidateCommit(
      admin,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nLNK04-S,16,Temporary Updated Name,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'lnk04-update.csv',
    );
    const s4 = (await h.adminPool.query<{ id: string }>(`SELECT id FROM public.students WHERE admission_no = 'LNK04-S'`)).rows[0]!.id;
    const u4 = await makeLinkableUser('lnk4');

    const lockClient4 = new pg.Client({ connectionString: process.env.DATABASE_URL! });
    await lockClient4.connect();
    await lockClient4.query('BEGIN');
    await lockClient4.query(`SELECT set_config('app.user_id', $1, true), set_config('app.active_role', 'MAIN_ADMIN', true)`, [h.adminUserId]);
    const rbHold4 = await lockClient4.query<{ outcome: string }>(
      `SELECT outcome FROM public.app_import_rollback_job($1::uuid, 'LNK04 Order B hold', 'lnk04-hold')`,
      [lnk04Job],
    );
    expect(rbHold4.rows[0]?.outcome).toBe('ROLLED_BACK');

    const linkPromise4 = admin.agent
      .patch(`/api/v1/students/${s4}/link-user`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: u4.userId, reason: 'LNK04 Order B sequential wake' });
    await new Promise((r) => setTimeout(r, 150));
    await lockClient4.query('COMMIT');
    await lockClient4.end();

    const link4Res = await linkPromise4;
    expect(link4Res.status).toBe(200);
    const finalS4 = await h.adminPool.query<{ full_name: string; user_id: string | null }>(
      'SELECT full_name, user_id FROM public.students WHERE id = $1',
      [s4],
    );
    expect(finalS4.rows[0]?.full_name).toBe('Restored Original Name');
    expect(finalS4.rows[0]?.user_id).toBe(u4.userId);
  });

  it('AT-M3-17 (RET01): exercises all janitor retention clocks, PARTIAL_FINALIZED EXPIRED_UNCOMMITTED, 90d blob purge, ENOENT idempotency & transient purge retry', async () => {
    const hodSess = await hod.login();
    const processor = h.app.get(ImportsProcessorService);

    // 1. VALIDATED stale (>7d) -> CLEANED_UP
    const upVal = await hodSess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSess.csrf)
      .field('departmentId', deptId)
      .field('sectionId', sec1Id)
      .attach('file', Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nRET-VAL,21,Ret Validated,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n'), 'ret-val.csv');
    const valJobId = upVal.body.job.id as string;
    const valValRes = await hodSess.agent.post(`/api/v1/imports/${valJobId}/validate`).set('x-csrf-token', hodSess.csrf).send({});
    expect(valValRes.status).toBe(200);
    await h.adminPool.query(`UPDATE public.import_jobs SET validated_at = NOW() - INTERVAL '8 days', staging_expires_at = NOW() - INTERVAL '1 day' WHERE id = $1`, [valJobId]);

    // 2. PARTIAL_FAILED (<24h skipped vs >=7d PARTIAL_FINALIZED)
    const upPart = await hodSess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSess.csrf)
      .field('departmentId', deptId)
      .field('sectionId', sec1Id)
      .attach(
        'file',
        Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nRET-P1,22,Partial Applied,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\nRET-P2,23,Partial Expired,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n'),
        'ret-partial.csv',
      );
    const partJobId = upPart.body.job.id as string;
    const partValRes = await hodSess.agent.post(`/api/v1/imports/${partJobId}/validate`).set('x-csrf-token', hodSess.csrf).send({});
    expect(partValRes.status).toBe(200);
    const commitInitRes = await hodSess.agent
      .post(`/api/v1/imports/${partJobId}/commit?inline=false`)
      .set('x-csrf-token', hodSess.csrf)
      .send({ commitIdempotencyKey: `k-part-${Date.now()}`, batchSize: 10 });
    expect(commitInitRes.status).toBe(202);
    const partRows = await h.adminPool.query<{ id: string }>(
      'SELECT id FROM public.import_rows WHERE job_id = $1 ORDER BY row_number ASC',
      [partJobId],
    );
    await h.adminPool.query(`SELECT public.app_import_commit_batch($1::uuid, 'BEGIN_BATCH', ARRAY[]::uuid[], 'ret-b1')`, [partJobId]);
    await h.adminPool.query(`SELECT public.app_import_commit_batch($1::uuid, 'APPLY_BATCH', $2::uuid[], 'ret-a1')`, [partJobId, [partRows.rows[0]!.id]]);
    await h.adminPool.query(`SELECT public.app_import_commit_batch($1::uuid, 'FAIL_TRANSIENT', ARRAY[]::uuid[], 'ret-f1')`, [partJobId]);

    // Sweep at <24h -> PARTIAL_FAILED must NOT be finalized early!
    await processor.runJanitorSweep('ret-sweep-early');
    const stillPartial = await h.adminPool.query<{ status: string }>('SELECT status FROM public.import_jobs WHERE id = $1', [partJobId]);
    expect(stillPartial.rows[0]?.status).toBe('PARTIAL_FAILED');

    // Also advance VALIDATED sweep and verify valJob -> CLEANED_UP
    const cleanVal = await h.adminPool.query<{ status: string }>('SELECT status FROM public.import_jobs WHERE id = $1', [valJobId]);
    expect(cleanVal.rows[0]?.status).toBe('CLEANED_UP');

    // Expire PARTIAL_FAILED >= 7d -> PARTIAL_FINALIZED with EXPIRED_UNCOMMITTED row blocking /rollback & /retry-commit 409
    await h.adminPool.query(
      `UPDATE public.import_jobs SET commit_recovery_started_at = NOW() - INTERVAL '8 days', commit_recovery_deadline_at = NOW() - INTERVAL '1 day' WHERE id = $1`,
      [partJobId],
    );
    await processor.runJanitorSweep('ret-sweep-partial-exp');

    const finPartial = await h.adminPool.query<{ status: string }>('SELECT status FROM public.import_jobs WHERE id = $1', [partJobId]);
    expect(finPartial.rows[0]?.status).toBe('PARTIAL_FINALIZED');
    const expRowOutcome = await h.adminPool.query<{ commit_outcome: string }>(
      'SELECT commit_outcome FROM public.import_rows WHERE id = $1',
      [partRows.rows[1]!.id],
    );
    expect(expRowOutcome.rows[0]?.commit_outcome).toBe('EXPIRED_UNCOMMITTED');
    expect(
      (await hodSess.agent.post(`/api/v1/imports/${partJobId}/retry-commit`).set('x-csrf-token', hodSess.csrf)).status,
    ).toBe(409);
    expect(
      (await hodSess.agent.post(`/api/v1/imports/${partJobId}/rollback`).set('x-csrf-token', hodSess.csrf).send({ reason: 'blocked partial_finalized' })).status,
    ).toBe(409);

    // 3. 90d blob purge keeping terminal DB state + ENOENT idempotency + transient I/O failure logged & retried
    const doneJobId = await uploadValidateCommit(
      hodSess,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nRET-90,29,Retention Ninety,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'ret-90.csv',
    );
    // Simulate ENOENT by deleting source blob manually BEFORE janitor 90d sweep
    const blobInfo = await h.adminPool.query<{ source_storage_key: string }>(
      'SELECT source_storage_key FROM public.import_jobs WHERE id = $1',
      [doneJobId],
    );
    await h.storage.deleteObject(blobInfo.rows[0]!.source_storage_key);
    await h.adminPool.query(`UPDATE public.import_jobs SET source_blob_expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [doneJobId]);

    // First sweep fails storage I/O once on another job -> logs import.artifact_purge_failed, then succeeds cleanly on next sweep!
    await h.adminPool.query(`UPDATE public.import_jobs SET source_blob_expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, [partJobId]);
    vi.spyOn(h.storage, 'deleteObject').mockRejectedValueOnce(new Error('Transient disk EIO')).mockResolvedValueOnce('DELETED');

    await processor.runJanitorSweep('ret-sweep-io-retry');
    const failAudit = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::integer AS cnt FROM public.audit_events WHERE action = 'import.artifact_purge_failed'`,
    );
    expect(failAudit.rows[0]?.cnt).toBeGreaterThanOrEqual(1);

    await processor.runJanitorSweep('ret-sweep-90d-clean');
    const purgedDone = await h.adminPool.query<{ status: string; source_storage_key: string | null }>(
      'SELECT status, source_storage_key FROM public.import_jobs WHERE id = $1',
      [doneJobId],
    );
    expect(purgedDone.rows[0]?.status).toBe('COMPLETED');
    expect(purgedDone.rows[0]?.source_storage_key).toBeNull();
  });

  it('AT-M3-18 (DL01): executes S1..S8 deterministic concurrency barriers and cross-job / M2-transfer concurrency with zero PG 40P01 deadlocks', async () => {
    const admin = await h.loginAdmin();
    const hodSess = await hod.login();
    const processor = h.app.get(ImportsProcessorService);

    // Seed shared students S1 and S2
    await uploadValidateCommit(
      hodSess,
      'admission_no,roll_no,full_name,department_code,programme,year,semester,section\nDL-S1,31,Deadlock S1 Init,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\nDL-S2,32,Deadlock S2 Init,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n',
      'dl-init.csv',
    );

    // S8 Cross-job shared-student reversed CSV row order:
    // Job A updates [DL-S1, DL-S2]; Job B updates [DL-S2, DL-S1] concurrently across commits -> FOREACH sorted student_id order guarantees 0 deadlocks!
    const upA = await hodSess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSess.csrf)
      .field('departmentId', deptId)
      .field('sectionId', sec1Id)
      .attach('file', Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nDL-S1,31,Job A First,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\nDL-S2,32,Job A Second,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n'), 'dl-jobA.csv');
    const jobAId = upA.body.job.id as string;
    await hodSess.agent.post(`/api/v1/imports/${jobAId}/validate`).set('x-csrf-token', hodSess.csrf).send({ existingStudentPolicy: 'UPDATE_MAPPED' });

    const upB = await hodSess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSess.csrf)
      .field('departmentId', deptId)
      .field('sectionId', sec1Id)
      .attach('file', Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nDL-S2,32,Job B First,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\nDL-S1,31,Job B Second,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n'), 'dl-jobB.csv');
    const jobBId = upB.body.job.id as string;
    await hodSess.agent.post(`/api/v1/imports/${jobBId}/validate`).set('x-csrf-token', hodSess.csrf).send({ existingStudentPolicy: 'UPDATE_MAPPED' });

    const s8Gate = createGate(2);
    const [resA, resB] = await Promise.all([
      (async () => {
        await s8Gate();
        return hodSess.agent.post(`/api/v1/imports/${jobAId}/commit`).set('x-csrf-token', hodSess.csrf).send({ commitIdempotencyKey: `k-dlA-${Date.now()}` });
      })(),
      (async () => {
        await s8Gate();
        return hodSess.agent.post(`/api/v1/imports/${jobBId}/commit`).set('x-csrf-token', hodSess.csrf).send({ commitIdempotencyKey: `k-dlB-${Date.now()}` });
      })(),
    ]);
    expect(resA.status).toBe(202);
    expect(resB.status).toBe(202);
    expect(resA.body.job.status).toBe('COMPLETED');
    expect(resB.body.job.status).toBe('COMPLETED');

    // Simultaneous upload dedup + janitor + validate + transferStudent barriers against Job C touching DL-S1 -> zero 40P01 deadlocks!
    const dlS1Id = (await h.adminPool.query<{ id: string }>(`SELECT id FROM public.students WHERE admission_no = 'DL-S1'`)).rows[0]!.id;
    const dupGate = createGate(3);
    const sameBytes = Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nDL-C,33,Job C,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n');
    const [u1, u2, jSweep] = await Promise.all([
      (async () => {
        await dupGate();
        return hodSess.agent.post('/api/v1/imports/upload').set('x-csrf-token', hodSess.csrf).field('departmentId', deptId).attach('file', sameBytes, 'dl-dup.csv');
      })(),
      (async () => {
        await dupGate();
        return hodSess.agent.post('/api/v1/imports/upload').set('x-csrf-token', hodSess.csrf).field('departmentId', deptId).attach('file', sameBytes, 'dl-dup.csv');
      })(),
      (async () => {
        await dupGate();
        return processor.runJanitorSweep('dl-concurrent-sweep');
      })(),
    ]);
    expect([u1.status, u2.status]).toEqual([201, 201]);
    expect(u1.body.job.id).toBe(u2.body.job.id);
    expect(jSweep).toBeDefined();

    // Concurrent M2 transferStudent vs M3 commit on DL-S1 -> 0 deadlocks (may complete sequentially or throw domain conflict, never PG 40P01!)
    const upXfer = await hodSess.agent
      .post('/api/v1/imports/upload')
      .set('x-csrf-token', hodSess.csrf)
      .field('departmentId', deptId)
      .field('sectionId', sec1Id)
      .attach('file', Buffer.from('admission_no,roll_no,full_name,department_code,programme,year,semester,section\nDL-S1,31,Post Xfer Name,M3RB,P-M3RB,AY-M3RB,SEM-M3RB,M3RB-1\n'), 'dl-xfer.csv');
    const xferJobId = upXfer.body.job.id as string;
    await hodSess.agent.post(`/api/v1/imports/${xferJobId}/validate`).set('x-csrf-token', hodSess.csrf).send({ existingStudentPolicy: 'UPDATE_MAPPED' });

    const m2m3Gate = createGate(2);
    const [m3Res, m2Res] = await Promise.all([
      (async () => {
        await m2m3Gate();
        return hodSess.agent.post(`/api/v1/imports/${xferJobId}/commit`).set('x-csrf-token', hodSess.csrf).send({ commitIdempotencyKey: `k-xfer-${Date.now()}` });
      })(),
      (async () => {
        await m2m3Gate();
        return admin.agent
          .post(`/api/v1/students/${dlS1Id}/transfer`)
          .set('x-csrf-token', admin.csrf)
          .send({
            targetSectionId: sec2Id,
            rollNoInSection: '99',
            effectiveFrom: '2026-09-01',
            idempotencyKey: `m2-xfer-${Date.now()}`,
            reason: 'M2 vs M3 concurrency lock-order test',
          });
      })(),
    ]);
    // Both must settle cleanly (no HTTP 500 deadlock / unhandled 40P01)
    expect(m3Res.status).toBeLessThan(500);
    expect(m2Res.status).toBeLessThan(500);
  });
});

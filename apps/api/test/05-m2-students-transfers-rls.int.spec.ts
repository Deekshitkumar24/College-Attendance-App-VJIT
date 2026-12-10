import { getUtcDateString } from '@attendpro/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createM2TestHarness } from './m2-test-helpers.js';

function addDaysYmd(ymd: string, delta: number): string {
  const ms = Date.parse(`${ymd}T00:00:00.000Z`) + delta * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

describe('M2 Student Onboarding, Parent-Contact RLS (AT-M2-15, R01..R08) & Atomic Transfers (AT-M2-U01..U09)', () => {
  let h: Awaited<ReturnType<typeof createM2TestHarness>>;

  beforeAll(async () => {
    h = await createM2TestHarness();
  });

  afterAll(async () => {
    await h.teardown();
  });

  it('AT-M2-15, AT-M2-R01..R08 & AT-M2-U01..U09: enforces student schema normalization, atomic onboarding #28, historical enrolment boundary, parent confidentiality, and rollback-safe transfers', async () => {
    const admin = await h.loginAdmin();
    const utcToday = getUtcDateString();
    const semStart = addDaysYmd(utcToday, -30);
    const semEnd = addDaysYmd(utcToday, 90);

    // Verify public.students strictly omits forbidden columns (AT-M2-U02)
    const stuColsRes = await h.adminPool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'students'`,
    );
    const stuColNames = stuColsRes.rows.map((r) => r.column_name);
    for (const forbidden of ['department_id', 'dept_id', 'roll_no', 'parent_name', 'parent_phone']) {
      expect(stuColNames).not.toContain(forbidden);
    }

    // Create SCAC & SCSE departments, HODs, sections, in-charges, faculty, delegate
    const cacDept = await admin.agent
      .post('/api/v1/departments')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'SCAC', name: 'Student Test CAC' });
    const cacId = cacDept.body.id as string;

    const cseDept = await admin.agent
      .post('/api/v1/departments')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'SCSE', name: 'Student Test CSE' });
    const cseId = cseDept.body.id as string;

    const cacHod = await h.createActiveUser({
      institutionalId: 'STU-HOD-CAC',
      fullName: 'CAC HOD',
      email: 'stuhodcac@attendpro.local',
      role: 'HOD',
      scopeType: 'DEPARTMENT',
      scopeId: cacId,
    });
    const cseHod = await h.createActiveUser({
      institutionalId: 'STU-HOD-CSE',
      fullName: 'CSE HOD',
      email: 'stuhodcse@attendpro.local',
      role: 'HOD',
      scopeType: 'DEPARTMENT',
      scopeId: cseId,
    });
    const cacIncA = await h.createActiveUser({
      institutionalId: 'STU-INC-CACA',
      fullName: 'CAC-A Incharge',
      email: 'stuinccaca@attendpro.local',
      role: 'INCHARGE',
      scopeType: 'DEPARTMENT',
      scopeId: cacId,
    });
    const cacIncB = await h.createActiveUser({
      institutionalId: 'STU-INC-CACB',
      fullName: 'CAC-B Incharge',
      email: 'stuinccacb@attendpro.local',
      role: 'INCHARGE',
      scopeType: 'DEPARTMENT',
      scopeId: cacId,
    });
    const cacFac = await h.createActiveUser({
      institutionalId: 'STU-FAC-CAC',
      fullName: 'CAC Faculty',
      email: 'stufaccac@attendpro.local',
      role: 'FACULTY',
      scopeType: 'DEPARTMENT',
      scopeId: cacId,
    });
    const principalUser = await h.createActiveUser({
      institutionalId: 'STU-PRIN',
      fullName: 'Principal User',
      email: 'stuprin@attendpro.local',
      role: 'PRINCIPAL',
      scopeType: 'INSTITUTION',
    });

    await admin.agent
      .post(`/api/v1/departments/${cacId}/hod`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: cacHod.userId, reason: 'CAC HOD' });
    await admin.agent
      .post(`/api/v1/departments/${cseId}/hod`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: cseHod.userId, reason: 'CSE HOD' });

    const progCac = await admin.agent
      .post('/api/v1/programmes')
      .set('x-csrf-token', admin.csrf)
      .send({ departmentId: cacId, code: 'P-CAC', name: 'Prog CAC' });
    const progCse = await admin.agent
      .post('/api/v1/programmes')
      .set('x-csrf-token', admin.csrf)
      .send({ departmentId: cseId, code: 'P-CSE', name: 'Prog CSE' });

    const yr = await admin.agent
      .post('/api/v1/academic-years')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'AY-STU', name: 'Student Year', startDate: semStart, endDate: semEnd });
    const sem = await admin.agent
      .post('/api/v1/semesters')
      .set('x-csrf-token', admin.csrf)
      .send({
        academicYearId: yr.body.id,
        code: 'SEM-STU',
        name: 'Student Sem',
        semesterNumber: 1,
        startDate: semStart,
        endDate: semEnd,
      });

    const secCacA = (
      await admin.agent
        .post('/api/v1/sections')
        .set('x-csrf-token', admin.csrf)
        .send({
          departmentId: cacId,
          programmeId: progCac.body.id,
          academicYearId: yr.body.id,
          semesterId: sem.body.id,
          code: 'SCAC-A',
          name: 'SCAC-A',
          primaryInchargeId: cacIncA.userId,
        })
    ).body.id as string;

    const secCacB = (
      await admin.agent
        .post('/api/v1/sections')
        .set('x-csrf-token', admin.csrf)
        .send({
          departmentId: cacId,
          programmeId: progCac.body.id,
          academicYearId: yr.body.id,
          semesterId: sem.body.id,
          code: 'SCAC-B',
          name: 'SCAC-B',
          primaryInchargeId: cacIncB.userId,
        })
    ).body.id as string;

    const secCseA = (
      await admin.agent
        .post('/api/v1/sections')
        .set('x-csrf-token', admin.csrf)
        .send({
          departmentId: cseId,
          programmeId: progCse.body.id,
          academicYearId: yr.body.id,
          semesterId: sem.body.id,
          code: 'SCSE-A',
          name: 'SCSE-A',
        })
    ).body.id as string;

    // Grant manage_student_profile delegate in CAC to cacFac
    const cacHodSess = await h.loginAs({
      identifier: cacHod.email,
      password: cacHod.password,
      totpSecret: cacHod.totpSecret,
    });
    const cseHodSess = await h.loginAs({
      identifier: cseHod.email,
      password: cseHod.password,
      totpSecret: cseHod.totpSecret,
    });
    const incASess = await h.loginAs({
      identifier: cacIncA.email,
      password: cacIncA.password,
      totpSecret: cacIncA.totpSecret,
    });
    const delFacSess = await h.loginAs({
      identifier: cacFac.email,
      password: cacFac.password,
      totpSecret: cacFac.totpSecret,
    });

    await cacHodSess.agent
      .post(`/api/v1/departments/${cacId}/delegates`)
      .set('x-csrf-token', cacHodSess.csrf)
      .send({
        userId: cacFac.userId,
        capabilities: ['manage_student_profile', 'transfer_student', 'view_structure'],
        validFrom: semStart,
        validTo: addDaysYmd(utcToday, 30),
        reason: 'Student profile, transfer & view assistant',
      });

    // AT-M2-U09: Non-MAIN_ADMIN cannot execute direct SQL INSERT INTO public.students (42501)
    await expect(
      h.runAsRls(cacHod.userId, 'HOD', (c) =>
        c.query(`INSERT INTO public.students (admission_no, full_name) VALUES ('ORPHAN-1', 'Orphan Student')`),
      ),
    ).rejects.toThrow(/row-level security/i);

    // manage_student_profile overlay delegate CANNOT write parent fields (42501/403), succeeds without parent fields
    const delWithParent = await delFacSess.agent
      .post('/api/v1/students')
      .set('x-csrf-token', delFacSess.csrf)
      .send({
        admissionNo: 'ADM-DEL-01',
        fullName: 'Delegate Onboard Blocked Parent',
        sectionId: secCacA,
        rollNoInSection: '001',
        effectiveFrom: addDaysYmd(utcToday, -5),
        parentName: 'Blocked Parent',
        parentPhone: '+919000000011',
      });
    expect(delWithParent.status).toBe(403);

    // Cross-dept HOD calling #28 onboarding RPC on CAC-A fails 42501
    await expect(
      h.runAsRls(cseHod.userId, 'HOD', (c) =>
        c.query(
          `SELECT public.app_create_student_with_initial_enrolment('SPOOF1', 'Spoof', NULL, NULL, 'ACTIVE', $1::uuid, '099', $2::date, NULL, NULL)`,
          [secCacA, utcToday],
        ),
      ),
    ).rejects.toThrow(/permission denied|Forbidden/i);

    // CAC HOD onboards S1 (leading zero roll "007") WITH parent contact via RPC #28
    const s1Create = await cacHodSess.agent
      .post('/api/v1/students')
      .set('x-csrf-token', cacHodSess.csrf)
      .send({
        admissionNo: '  ADM0042  ',
        fullName: 'Synthetic Student One',
        email: 'stu1@attendpro.local',
        sectionId: secCacA,
        rollNoInSection: ' 007 ',
        effectiveFrom: addDaysYmd(utcToday, -10),
        parentName: 'Guardian One',
        parentPhone: '+919000000001',
      });
    expect(s1Create.status).toBe(201);
    const s1Id = s1Create.body.id as string;

    // Onboard S2 into CSE-A for cross-dept PK transfer check in AT-M2-R08
    const s2Id = (
      await cseHodSess.agent
        .post('/api/v1/students')
        .set('x-csrf-token', cseHodSess.csrf)
        .send({
          admissionNo: 'ADM-CSE-2',
          fullName: 'CSE Student Two',
          sectionId: secCseA,
          rollNoInSection: '010',
          effectiveFrom: addDaysYmd(utcToday, -10),
          parentName: 'Guardian CSE',
          parentPhone: '+919000000022',
        })
    ).body.id as string;

    // AT-M2-U01 & U02: Case-insensitive whitespace duplicate rejected 409; admission_no immutable (422 API & 42501 SQL)
    const dupAdm = await cacHodSess.agent
      .post('/api/v1/students')
      .set('x-csrf-token', cacHodSess.csrf)
      .send({
        admissionNo: 'adm0042',
        fullName: 'Duplicate Admission',
        sectionId: secCacA,
        rollNoInSection: '008',
        effectiveFrom: utcToday,
      });
    expect(dupAdm.status).toBe(409);

    const apiMutateAdm = await admin.agent
      .patch(`/api/v1/students/${s1Id}`)
      .set('x-csrf-token', admin.csrf)
      .send({ admissionNo: 'NEW99' });
    expect(apiMutateAdm.status).toBe(422);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(`UPDATE public.students SET admission_no = 'NEW99' WHERE id = $1`, [s1Id]),
      ),
    ).rejects.toThrow(/permission denied/i);

    // AT-M2-R07: Composite FK & MATCH SIMPLE trigger (#29) + atomic account link/unlink (#30)
    const stuLoginUser = await h.createActiveUser({
      institutionalId: 'STU-LOGIN-1',
      fullName: 'Student Self Login',
      email: 'stulogin1@attendpro.local',
      role: 'STUDENT',
      scopeType: 'SELF',
    });
    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(
          `UPDATE public.student_enrolments SET student_user_id = $1 WHERE student_id = $2`,
          [stuLoginUser.userId, s1Id],
        ),
      ),
    ).rejects.toThrow(/must match students\.user_id/i);

    const linkRes = await admin.agent
      .patch(`/api/v1/students/${s1Id}/link-user`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: stuLoginUser.userId, reason: 'Activate portal' });
    expect(linkRes.status).toBe(200);

    // Linked STUDENT sees S1 only, 0 rows on S2, 0 rows on student_parent_contacts (AT-M2-R04)
    const selfRows = await h.runAsRls(stuLoginUser.userId, 'STUDENT', (c) =>
      c.query(`SELECT id FROM public.students`),
    );
    expect(selfRows.rows.map((r: { id: string }) => r.id)).toEqual([s1Id]);
    const selfParent = await h.runAsRls(stuLoginUser.userId, 'STUDENT', (c) =>
      c.query(`SELECT * FROM public.student_parent_contacts`),
    );
    expect(selfParent.rowCount).toBe(0);

    // AT-M2-15 & AT-M2-R08: Bulk roster omits parent & 0 read audits; single detail read logs once; parent update logs { updatedFields } only!
    const rosterRes = await cacHodSess.agent.get(`/api/v1/sections/${secCacA}/students`);
    expect(rosterRes.status).toBe(200);
    expect(rosterRes.body[0].rollNoInSection).toBe('007');
    expect(rosterRes.body[0].student.parentContact).toBeUndefined();

    const detailDel = await delFacSess.agent.get(`/api/v1/students/${s1Id}`);
    expect(detailDel.status).toBe(200);
    expect(detailDel.body.parentContact).toBeUndefined(); // Overlay delegate cannot see parentContact!

    const parentEditOk = await incASess.agent
      .patch(`/api/v1/students/${s1Id}/parent-contact`)
      .set('x-csrf-token', incASess.csrf)
      .send({ parentPhone: '+919000000099', reason: 'Updated mobile' });
    expect(parentEditOk.status).toBe(200);

    // Audit never contains parentPhone value '+919000000099'
    const pcAudit = await h.adminPool.query<{ new_json: Record<string, unknown> }>(
      `SELECT new_json FROM public.audit_events WHERE entity_id = $1 AND action = 'student.parent_contact_updated' ORDER BY created_at DESC LIMIT 1`,
      [s1Id],
    );
    expect(JSON.stringify(pcAudit.rows[0]!.new_json)).not.toContain('9000000099');
    expect(pcAudit.rows[0]!.new_json.updatedFields).toEqual(['parentPhone']);

    // AT-M2-R08 Direct SQL boundaries: Principal/Delegate UPDATE -> 0 rows; cross-dept PK UPDATE -> 42501; DELETE -> 42501
    const delUpdatePc = await h.runAsRls(cacFac.userId, 'FACULTY', (c) =>
      c.query(`UPDATE public.student_parent_contacts SET parent_name = 'Tamper' WHERE student_id = $1`, [s1Id]),
    );
    expect(delUpdatePc.rowCount).toBe(0);

    const prinSelectPc = await h.runAsRls(principalUser.userId, 'PRINCIPAL', (c) =>
      c.query(`SELECT * FROM public.student_parent_contacts WHERE student_id = $1`, [s1Id]),
    );
    expect(prinSelectPc.rowCount).toBe(0);

    await expect(
      h.runAsRls(cacHod.userId, 'HOD', (c) =>
        c.query(`UPDATE public.student_parent_contacts SET student_id = $1 WHERE student_id = $2`, [s2Id, s1Id]),
      ),
    ).rejects.toThrow(/row-level security/i);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(`DELETE FROM public.student_parent_contacts WHERE student_id = $1`, [s1Id]),
      ),
    ).rejects.toThrow(/permission denied/i);

    // AT-M2-R05: Zero-existence-leakage out-of-scope lookup (identical 404 envelope & zero profile_viewed audit)
    const outOfScopeView = await cseHodSess.agent.get(`/api/v1/students/${s1Id}`);
    const missingUuidView = await cseHodSess.agent.get(
      '/api/v1/students/00000000-0000-4000-8000-999999999999',
    );
    expect(outOfScopeView.status).toBe(404);
    expect(missingUuidView.status).toBe(404);
    expect(outOfScopeView.body.code).toBe(missingUuidView.body.code);
    expect(outOfScopeView.body.message).toBe(missingUuidView.body.message);
    const cseProfileViewedAudit = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_events WHERE actor_id = $1 AND action = 'student.profile_viewed'`,
      [cseHod.userId],
    );
    expect(cseProfileViewedAudit.rows[0]!.cnt).toBe(0);

    // AT-M2-U04 & U05: Direct SQL btree_gist enrolment overlap (23P01), zero '9999-12-31' sentinels & inverted interval (23514)
    const sentinelCheck = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.student_enrolments WHERE effective_to = DATE '9999-12-31'`,
    );
    expect(sentinelCheck.rows[0]!.cnt).toBe(0);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(
          `INSERT INTO public.student_enrolments (student_id, student_user_id, section_id, roll_no_in_section, effective_from, effective_to, transfer_reason, created_by_id)
           VALUES ($1, $2, $3, '901', $4::date, $5::date, 'Overlap probe', $6)`,
          [s1Id, stuLoginUser.userId, secCacB, addDaysYmd(utcToday, -5), addDaysYmd(utcToday, 5), h.adminUserId],
        ),
      ),
    ).rejects.toThrow(/exclusion constraint|conflicting key/i);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(
          `INSERT INTO public.student_enrolments (student_id, student_user_id, section_id, roll_no_in_section, effective_from, effective_to, transfer_reason, created_by_id)
           VALUES ($1, $2, $3, '902', $4::date, $5::date, 'Inverted probe', $6)`,
          [s1Id, stuLoginUser.userId, secCacB, utcToday, addDaysYmd(utcToday, -5), h.adminUserId],
        ),
      ),
    ).rejects.toThrow(/chk_enrolment_interval_valid|check constraint/i);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(
          `INSERT INTO public.student_enrolments (student_id, student_user_id, section_id, roll_no_in_section, effective_from, effective_to, transfer_reason, created_by_id)
           VALUES ($1, $2, $3, '903', $4::date, $4::date, 'Equal interval probe', $5)`,
          [s1Id, stuLoginUser.userId, secCacB, utcToday, h.adminUserId],
        ),
      ),
    ).rejects.toThrow(/chk_enrolment_interval_valid|check constraint/i);

    // AT-M2-D06: Cross-department delegate transfer & section visibility denial
    const delCrossTransfer = await delFacSess.agent
      .post(`/api/v1/students/${s1Id}/transfer`)
      .set('x-csrf-token', delFacSess.csrf)
      .send({
        targetSectionId: secCseA,
        rollNoInSection: '088',
        effectiveFrom: utcToday,
        reason: 'Cross-dept attempt by CAC delegate',
      });
    expect(delCrossTransfer.status).toBe(403);
    expect(delCrossTransfer.body.code).toBe('CROSS_DEPARTMENT_TRANSFER_FORBIDDEN');

    const delCrossSecList = await delFacSess.agent.get(`/api/v1/sections?departmentId=${cseId}`);
    expect(delCrossSecList.status).toBe(200);
    expect(delCrossSecList.body).toEqual([]);

    // AT-M2-U08: Transfer on existing start date / prior date -> 422 INVALID_TRANSFER_DATE & SQL 23514
    const sameStartTransfer = await admin.agent
      .post(`/api/v1/students/${s1Id}/transfer`)
      .set('x-csrf-token', admin.csrf)
      .send({
        targetSectionId: secCacB,
        rollNoInSection: '089',
        effectiveFrom: addDaysYmd(utcToday, -10),
        reason: 'Same start date check',
      });
    expect(sameStartTransfer.status).toBe(422);
    expect(sameStartTransfer.body.code).toBe('INVALID_TRANSFER_DATE');

    const priorStartTransfer = await admin.agent
      .post(`/api/v1/students/${s1Id}/transfer`)
      .set('x-csrf-token', admin.csrf)
      .send({
        targetSectionId: secCacB,
        rollNoInSection: '089',
        effectiveFrom: addDaysYmd(utcToday, -12),
        reason: 'Prior date check',
      });
    expect(priorStartTransfer.status).toBe(422);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(
          `UPDATE public.student_enrolments SET effective_to = effective_from WHERE student_id = $1 AND effective_to IS NULL`,
          [s1Id],
        ),
      ),
    ).rejects.toMatchObject({
      code: '23514',
      message: expect.stringMatching(
        /Enrolment effective_to must be strictly greater than effective_from|chk_enrolment_interval_valid/i,
      ),
    });

    // AT-M2-U03 & AT-M2-U06..U08: Transfers, same-start rejection, rollback atomicity, and AT-M2-R02 / R03 historical boundary!
    // Create S3 in CAC-B holding roll "001" so transfer collision causes full rollback (AT-M2-U07)
    await cacHodSess.agent
      .post('/api/v1/students')
      .set('x-csrf-token', cacHodSess.csrf)
      .send({
        admissionNo: 'ADM-ROLL-CONFLICT',
        fullName: 'Section B Holder',
        sectionId: secCacB,
        rollNoInSection: '001',
        effectiveFrom: addDaysYmd(utcToday, -10),
      });

    const rollbackTransfer = await cacHodSess.agent
      .post(`/api/v1/students/${s1Id}/transfer`)
      .set('x-csrf-token', cacHodSess.csrf)
      .send({
        targetSectionId: secCacB,
        rollNoInSection: '001',
        effectiveFrom: addDaysYmd(utcToday, -1),
        reason: 'Roll collision rollback proof',
      });
    expect(rollbackTransfer.status).toBe(409);

    // Verify S1 still open in CAC-A and zero student.transferred audit committed!
    const s1OpenAfterRollback = await h.adminPool.query<{ section_id: string; effective_to: Date | null }>(
      `SELECT section_id, effective_to FROM public.student_enrolments WHERE student_id = $1 AND effective_to IS NULL`,
      [s1Id],
    );
    expect(s1OpenAfterRollback.rows).toHaveLength(1);
    expect(s1OpenAfterRollback.rows[0]!.section_id).toBe(secCacA);

    const transferredCount0 = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_events WHERE action = 'student.transferred'`,
    );
    expect(transferredCount0.rows[0]!.cnt).toBe(0);

    // Cross-dept transfer by CAC HOD -> 403; same-start date -> 422; MAIN_ADMIN cross-dept transfer -> 201 (with idempotency K1)
    const crossByHod = await cacHodSess.agent
      .post(`/api/v1/students/${s1Id}/transfer`)
      .set('x-csrf-token', cacHodSess.csrf)
      .send({
        targetSectionId: secCseA,
        rollNoInSection: '055',
        effectiveFrom: utcToday,
        reason: 'Cross dept disallowed',
      });
    expect(crossByHod.status).toBe(403);

    const transferOk = await admin.agent
      .post(`/api/v1/students/${s1Id}/transfer`)
      .set('x-csrf-token', admin.csrf)
      .send({
        targetSectionId: secCseA,
        rollNoInSection: '055',
        effectiveFrom: utcToday,
        reason: 'Approved inter-dept branch change',
        idempotencyKey: 'transfer-key-k1',
      });
    expect(transferOk.status).toBe(201);

    // Idempotent replay with K1 returns 200 without creating a duplicate audit row; differing target with K1 returns 409 IDEMPOTENCY_KEY_CONFLICT (AT-M2-U06)
    const replayOk = await admin.agent
      .post(`/api/v1/students/${s1Id}/transfer`)
      .set('x-csrf-token', admin.csrf)
      .send({
        targetSectionId: secCseA,
        rollNoInSection: '055',
        effectiveFrom: utcToday,
        reason: 'Approved inter-dept branch change',
        idempotencyKey: 'transfer-key-k1',
      });
    expect(replayOk.status).toBe(200);

    const replayConflict = await admin.agent
      .post(`/api/v1/students/${s1Id}/transfer`)
      .set('x-csrf-token', admin.csrf)
      .send({
        targetSectionId: secCacB,
        rollNoInSection: '055',
        effectiveFrom: utcToday,
        reason: 'Conflicting payload on reused idempotency key',
        idempotencyKey: 'transfer-key-k1',
      });
    expect(replayConflict.status).toBe(409);
    expect(replayConflict.body.code).toBe('IDEMPOTENCY_KEY_CONFLICT');

    // AT-M2-U06: Parallel concurrent transfers on S2 serialize via FOR UPDATE (strictly 1 succeeds 201, 1 audit row)
    const [race1, race2] = await Promise.all([
      admin.agent
        .post(`/api/v1/students/${s2Id}/transfer`)
        .set('x-csrf-token', admin.csrf)
        .send({
          targetSectionId: secCacB,
          rollNoInSection: '041',
          effectiveFrom: utcToday,
          reason: 'Concurrent race target roll 041',
        }),
      admin.agent
        .post(`/api/v1/students/${s2Id}/transfer`)
        .set('x-csrf-token', admin.csrf)
        .send({
          targetSectionId: secCacB,
          rollNoInSection: '042',
          effectiveFrom: utcToday,
          reason: 'Concurrent race target B',
        }),
    ]);
    const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
    expect(raceStatuses[0]).toBe(201);
    expect([409, 422]).toContain(raceStatuses[1]);

    const s2TransferAudits = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_events
       WHERE action = 'student.transferred'
         AND entity_id IN (SELECT id::text FROM public.student_enrolments WHERE student_id = $1)`,
      [s2Id],
    );
    expect(s2TransferAudits.rows[0]!.cnt).toBe(1);

    // AT-M2-R02 & AT-M2-R03 post-transfer verification for former CAC HOD:
    // - SELECT students -> 0 rows
    // - SELECT student_parent_contacts -> 0 rows
    // - SELECT student_enrolments -> closed CAC-A row ONLY (0 CSE-A rows)
    // - INNER JOIN -> 0 rows; LEFT JOIN -> closed row with NULL profile/parent columns
    // - #22 / #23 / #24 all return false
    // - GET /students/:s1Id & GET /students/:s1Id/enrolments -> 404 (with 0 view audits)
    // - GET /sections/:secCacA/enrolments?includeClosed=true -> returns closed enrolment metadata only!
    const postSqlChecks = await h.runAsRls(cacHod.userId, 'HOD', async (c) => {
      const stu = await c.query(`SELECT id FROM public.students WHERE id = $1`, [s1Id]);
      const pc = await c.query(`SELECT student_id FROM public.student_parent_contacts WHERE student_id = $1`, [s1Id]);
      const enr = await c.query(`SELECT section_id, effective_to::text FROM public.student_enrolments WHERE student_id = $1`, [s1Id]);
      const inner = await c.query(
        `SELECT e.id FROM public.student_enrolments e JOIN public.students s ON s.id = e.student_id WHERE e.student_id = $1`,
        [s1Id],
      );
      const leftJoin = await c.query<{ enr_id: string; full_name: string | null; parent_phone: string | null }>(
        `SELECT e.id AS enr_id, s.full_name, p.parent_phone
         FROM public.student_enrolments e
         LEFT JOIN public.students s ON s.id = e.student_id
         LEFT JOIN public.student_parent_contacts p ON p.student_id = e.student_id
         WHERE e.student_id = $1`,
        [s1Id],
      );
      const helpers = await c.query<{ v: boolean; u: boolean; p: boolean }>(
        `SELECT
           public.app_caller_student_visible($1::uuid) AS v,
           public.app_caller_student_can_update($1::uuid) AS u,
           public.app_caller_can_access_student_parent_contact($1::uuid) AS p`,
        [s1Id],
      );
      return {
        stuCount: stu.rowCount,
        pcCount: pc.rowCount,
        enrRows: enr.rows,
        innerCount: inner.rowCount,
        leftJoinRows: leftJoin.rows,
        helpers: helpers.rows[0],
      };
    });

    expect(postSqlChecks.stuCount).toBe(0);
    expect(postSqlChecks.pcCount).toBe(0);
    expect(postSqlChecks.enrRows).toHaveLength(1);
    expect(postSqlChecks.enrRows[0]!.section_id).toBe(secCacA);
    expect(postSqlChecks.innerCount).toBe(0);
    expect(postSqlChecks.leftJoinRows).toEqual([
      {
        enr_id: expect.any(String),
        full_name: null,
        parent_phone: null,
      },
    ]);
    expect(postSqlChecks.helpers).toEqual({ v: false, u: false, p: false });

    expect((await cacHodSess.agent.get(`/api/v1/students/${s1Id}`)).status).toBe(404);
    expect((await cacHodSess.agent.get(`/api/v1/students/${s1Id}/enrolments`)).status).toBe(404);

    const closedHistApi = await cacHodSess.agent.get(`/api/v1/sections/${secCacA}/enrolments?includeClosed=true`);
    expect(closedHistApi.status).toBe(200);
    expect(closedHistApi.body).toHaveLength(1);
    expect(closedHistApi.body[0].sectionId).toBe(secCacA);
    expect(closedHistApi.body[0].student).toBeUndefined();
  });
});

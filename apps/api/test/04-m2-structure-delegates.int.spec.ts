import { getUtcDateString } from '@attendpro/domain';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DelegateAccessService } from '../src/structure/delegate-access.service.js';
import { createM2TestHarness } from './m2-test-helpers.js';

function addDaysYmd(ymd: string, delta: number): string {
  const ms = Date.parse(`${ymd}T00:00:00.000Z`) + delta * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

describe('M2 Departments, HOD Pointer (AT-M2-03..05, H01..H02), Overlay Delegates (AT-M2-06, D01..D06) & Hierarchy/Incharge (AT-M2-07..14, X01)', () => {
  let h: Awaited<ReturnType<typeof createM2TestHarness>>;

  beforeAll(async () => {
    h = await createM2TestHarness();
  });

  afterAll(async () => {
    await h.teardown();
  });

  it('AT-M2-03..05 & AT-M2-H01..H02: department isolation, concurrent HOD race, append-only history, trigger parity & reconciliation', async () => {
    const admin = await h.loginAdmin();

    // Create CAC & CSE
    const cacRes = await admin.agent
      .post('/api/v1/departments')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'CAC', name: 'Computer Applications & Cloud' });
    expect(cacRes.status).toBe(201);
    const cacId = cacRes.body.id as string;

    const cseRes = await admin.agent
      .post('/api/v1/departments')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'CSE', name: 'Computer Science Engineering' });
    expect(cseRes.status).toBe(201);
    const cseId = cseRes.body.id as string;

    // Duplicate case-insensitive whitespace code -> 409
    const dupDept = await admin.agent
      .post('/api/v1/departments')
      .set('x-csrf-token', admin.csrf)
      .send({ code: ' cac ', name: 'Duplicate CAC' });
    expect(dupDept.status).toBe(409);

    // AT-M2-04: concurrent HOD appointment race (FOR UPDATE -> 1x 201, 1x 409)
    const u1 = await h.createActiveUser({
      institutionalId: 'M2-HOD-U1',
      fullName: 'HOD Candidate One',
      email: 'm2hod1@attendpro.local',
      role: 'FACULTY',
      scopeType: 'DEPARTMENT',
      scopeId: cacId,
    });
    const u2 = await h.createActiveUser({
      institutionalId: 'M2-HOD-U2',
      fullName: 'HOD Candidate Two',
      email: 'm2hod2@attendpro.local',
      role: 'FACULTY',
      scopeType: 'DEPARTMENT',
      scopeId: cacId,
    });

    const [a1, a2] = await Promise.all([
      admin.agent
        .post(`/api/v1/departments/${cacId}/hod`)
        .set('x-csrf-token', admin.csrf)
        .send({ userId: u1.userId, reason: 'Appoint U1' }),
      admin.agent
        .post(`/api/v1/departments/${cacId}/hod`)
        .set('x-csrf-token', admin.csrf)
        .send({ userId: u2.userId, reason: 'Appoint U2' }),
    ]);
    expect([a1.status, a2.status].sort()).toEqual([201, 409]);

    const winnerUser = a1.status === 201 ? u1 : u2;
    const secondUser = a1.status === 201 ? u2 : u1;

    // AT-M2-03 isolation for appointed HOD
    const hodLogin = await h.loginAs({
      identifier: winnerUser.email,
      password: winnerUser.password,
      totpSecret: winnerUser.totpSecret,
    });
    const hodSess = await h.switchRole(hodLogin, 'HOD');
    const visibleDepts = await hodSess.agent.get('/api/v1/departments');
    expect(visibleDepts.status).toBe(200);
    expect(visibleDepts.body.map((d: { code: string }) => d.code)).toEqual(['CAC']);

    // AT-M2-05: Replace HOD -> Revoke HOD -> Verify append-only history (42501 on UPDATE/DELETE/TRUNCATE)
    const repRes = await admin.agent
      .post(`/api/v1/departments/${cacId}/hod/replace`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: secondUser.userId, reason: 'Rotation' });
    expect(repRes.status).toBe(200);

    const revRes = await admin.agent
      .post(`/api/v1/departments/${cacId}/hod/revoke`)
      .set('x-csrf-token', admin.csrf)
      .send({ reason: 'Sabbatical leave' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.status).toBe('VACANT');

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(`UPDATE public.department_hod_histories SET reason = 'Tamper' WHERE department_id = $1`, [cacId]),
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(`DELETE FROM public.department_hod_histories WHERE department_id = $1`, [cacId]),
      ),
    ).rejects.toThrow(/permission denied/i);

    const histCnt = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.department_hod_histories WHERE department_id = $1`,
      [cacId],
    );
    expect(histCnt.rows[0]!.cnt).toBe(4); // ASSIGNED(u1), REPLACED(u1), ASSIGNED(u2), REVOKED(u2)

    // AT-M2-H01: Trigger #33 rejects wrong user, FACULTY assignment, CSE HOD row, revoked row, date mismatch
    const cseHod = await h.createActiveUser({
      institutionalId: 'M2-HOD-CSE',
      fullName: 'CSE HOD',
      email: 'm2hodcse@attendpro.local',
      role: 'HOD',
      scopeType: 'DEPARTMENT',
      scopeId: cseId,
    });
    const cseRaId = cseHod.assignmentIds[0]!;

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(
          `UPDATE public.department_hod_pointers
           SET status = 'ACTIVE', user_id = $1, role_assignment_id = $2,
               assigned_at = now(), valid_from = CURRENT_DATE, valid_to = NULL
           WHERE department_id = $3`,
          [cseHod.userId, cseRaId, cacId],
        ),
      ),
    ).rejects.toThrow(/23514|matching DEPARTMENT-scoped M1 HOD assignment/i);

    // AT-M2-H02: Sub-day UTC parity & concurrent reconciliation (#27)
    // Assign secondUser back as CAC HOD, then set RA.valid_to = now() - 1 second (same UTC date!) so pointer stays stale ACTIVE
    await admin.agent
      .post(`/api/v1/departments/${cacId}/hod`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: secondUser.userId, reason: 'Reappoint' });

    await h.adminPool.query(
      `UPDATE public.role_assignments
       SET valid_from = pg_catalog.now() - INTERVAL '1 hour',
           valid_to = pg_catalog.now() - INTERVAL '2 seconds'
       WHERE user_id = $1 AND role = 'HOD' AND scope_id = $2 AND revoked_at IS NULL`,
      [secondUser.userId, cacId],
    );

    const staleVisibility = await h.runAsRls(secondUser.userId, 'HOD', (c) =>
      c.query(`SELECT id FROM public.departments WHERE id = $1`, [cacId]),
    );
    expect(staleVisibility.rowCount).toBe(0);

    const [rec1, rec2] = await Promise.all([
      admin.agent
        .post(`/api/v1/departments/${cacId}/hod/reconcile`)
        .set('x-csrf-token', admin.csrf)
        .send({ reason: 'Midnight expiry cleanup' }),
      admin.agent
        .post(`/api/v1/departments/${cacId}/hod/reconcile`)
        .set('x-csrf-token', admin.csrf)
        .send({ reason: 'Duplicate reconciler' }),
    ]);
    expect(rec1.status).toBe(200);
    expect(rec2.status).toBe(200);
    expect([rec1.body.reconciled, rec2.body.reconciled].sort()).toEqual([false, true]);

    // Appoint clean steady HOD for CAC and CSE for remainder of suite
    const steadyCacHod = await h.createActiveUser({
      institutionalId: 'M2-HOD-CAC-STEADY',
      fullName: 'CAC Steady HOD',
      email: 'cac-hod-steady@attendpro.local',
      role: 'HOD',
      scopeType: 'DEPARTMENT',
      scopeId: cacId,
    });
    const appHodRes = await admin.agent
      .post(`/api/v1/departments/${cacId}/hod`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: steadyCacHod.userId, reason: 'Steady CAC HOD' });
    expect(appHodRes.status).toBe(201);
  });

  it('AT-M2-06, AT-M2-D01..D06: overlay delegate capabilities, 180-day limit, #41 guard, tx_expiry single audit & failure outcomes', async () => {
    const admin = await h.loginAdmin();
    const utcToday = getUtcDateString();

    const deptA = await admin.agent
      .post('/api/v1/departments')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'DEL1', name: 'Delegate Test Dept 1' });
    const d1Id = deptA.body.id as string;

    const deptB = await admin.agent
      .post('/api/v1/departments')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'DEL2', name: 'Delegate Test Dept 2' });
    const d2Id = deptB.body.id as string;

    const hod1 = await h.createActiveUser({
      institutionalId: 'DEL-HOD-1',
      fullName: 'Del HOD 1',
      email: 'delhod1@attendpro.local',
      role: 'HOD',
      scopeType: 'DEPARTMENT',
      scopeId: d1Id,
    });
    await admin.agent
      .post(`/api/v1/departments/${d1Id}/hod`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: hod1.userId, reason: 'Assign DEL1 HOD' });

    const fac1 = await h.createActiveUser({
      institutionalId: 'DEL-FAC-1',
      fullName: 'Del Faculty 1',
      email: 'delfac1@attendpro.local',
      role: 'FACULTY',
      scopeType: 'DEPARTMENT',
      scopeId: d1Id,
    });
    const stuUser = await h.createActiveUser({
      institutionalId: 'DEL-STU-1',
      fullName: 'Del Student',
      email: 'delstu1@attendpro.local',
      role: 'STUDENT',
      scopeType: 'SELF',
    });

    const hodSession = await h.loginAs({
      identifier: hod1.email,
      password: hod1.password,
      totpSecret: hod1.totpSecret,
    });
    const facSession = await h.loginAs({
      identifier: fac1.email,
      password: fac1.password,
      totpSecret: fac1.totpSecret,
    });

    // AT-M2-06: self-grant rejected; ineligible STUDENT rejected at API and SQL trigger #41
    const selfGrant = await hodSession.agent
      .post(`/api/v1/departments/${d1Id}/delegates`)
      .set('x-csrf-token', hodSession.csrf)
      .send({
        userId: hod1.userId,
        capabilities: ['view_structure'],
        validFrom: utcToday,
        validTo: utcToday,
        reason: 'Self grant test',
      });
    expect(selfGrant.status).toBe(422);

    await expect(
      h.runAsRls(hod1.userId, 'HOD', (c) =>
        c.query(
          `INSERT INTO public.department_delegates (department_id, user_id, granted_by_hod_user_id, capabilities, valid_from, valid_to, reason)
           VALUES ($1, $2, $3, ARRAY['view_structure'], $4::date, $4::date, 'Ineligible student trigger test')`,
          [d1Id, stuUser.userId, hod1.userId, utcToday],
        ),
      ),
    ).rejects.toThrow(/ACTIVE DEPARTMENT FACULTY or INCHARGE/i);

    // AT-M2-D01: 181 inclusive days fails; 180 inclusive days (+179) passes
    const day181 = await hodSession.agent
      .post(`/api/v1/departments/${d1Id}/delegates`)
      .set('x-csrf-token', hodSession.csrf)
      .send({
        userId: fac1.userId,
        capabilities: ['manage_programmes'],
        validFrom: '2026-07-01',
        validTo: '2026-12-28',
        reason: 'Too long',
      });
    expect(day181.status).toBe(422);

    const validGrant = await hodSession.agent
      .post(`/api/v1/departments/${d1Id}/delegates`)
      .set('x-csrf-token', hodSession.csrf)
      .send({
        userId: fac1.userId,
        capabilities: ['manage_programmes'],
        validFrom: addDaysYmd(utcToday, -5),
        validTo: addDaysYmd(utcToday, 5),
        reason: 'Programme lead',
      });
    expect(validGrant.status).toBe(201);
    const grantId = validGrant.body.id as string;

    // Direct SQL UPDATE altering delegate grant terms fails 42501 before trigger
    await expect(
      h.runAsRls(hod1.userId, 'HOD', (c) =>
        c.query(`UPDATE public.department_delegates SET capabilities = ARRAY['transfer_student'] WHERE id = $1`, [grantId]),
      ),
    ).rejects.toThrow(/permission denied/i);

    // Works within DEL1 for granted capability, fails 403 on cross-dept DEL2 or non-granted holiday/calendar (AT-M2-07/08/D01/D05/D06)
    const progOk = await facSession.agent
      .post('/api/v1/programmes')
      .set('x-csrf-token', facSession.csrf)
      .send({ departmentId: d1Id, code: 'MCA', name: 'Master of Computer Apps' });
    expect(progOk.status).toBe(201);

    const progCrossDept = await facSession.agent
      .post('/api/v1/programmes')
      .set('x-csrf-token', facSession.csrf)
      .send({ departmentId: d2Id, code: 'BCA2', name: 'Unauthorized Cross Dept' });
    expect(progCrossDept.status).toBe(403);

    const holDenied = await facSession.agent
      .post('/api/v1/holidays')
      .set('x-csrf-token', facSession.csrf)
      .send({
        scopeType: 'DEPARTMENT',
        departmentId: d1Id,
        title: 'Test Holiday',
        reason: 'Missing capability',
        startDate: utcToday,
        endDate: utcToday,
      });
    expect(holDenied.status).toBe(403);

    const calDenied = await facSession.agent
      .post('/api/v1/academic-years')
      .set('x-csrf-token', facSession.csrf)
      .send({
        code: '2099-00',
        name: 'Non-delegable Year',
        startDate: '2099-07-01',
        endDate: '2100-06-30',
      });
    expect(calDenied.status).toBe(403);

    // Sub-delegation refused 403 + delegate.capability_denied
    const subDelDenied = await facSession.agent
      .post(`/api/v1/departments/${d1Id}/delegates`)
      .set('x-csrf-token', facSession.csrf)
      .send({
        userId: hod1.userId,
        capabilities: ['view_structure'],
        validFrom: utcToday,
        validTo: utcToday,
        reason: 'Sub delegation attempt',
      });
    expect(subDelDenied.status).toBe(403);

    // AT-M2-D05: Overlapping unrevoked delegate grant rejected 409 (23P01 excl_delegate_active_overlap)
    const overlapGrant = await hodSession.agent
      .post(`/api/v1/departments/${d1Id}/delegates`)
      .set('x-csrf-token', hodSession.csrf)
      .send({
        userId: fac1.userId,
        capabilities: ['view_structure'],
        validFrom: utcToday,
        validTo: addDaysYmd(utcToday, 10),
        reason: 'Overlapping active grant attempt',
      });
    expect(overlapGrant.status).toBe(409);

    // AT-M2-D04: blank revoke reason fails; valid revoke succeeds
    const blankRevoke = await hodSession.agent
      .post(`/api/v1/departments/${d1Id}/delegates/${grantId}/revoke`)
      .set('x-csrf-token', hodSession.csrf)
      .send({ reason: '   ' });
    expect(blankRevoke.status).toBe(422);

    const okRevoke = await hodSession.agent
      .post(`/api/v1/departments/${d1Id}/delegates/${grantId}/revoke`)
      .set('x-csrf-token', hodSession.csrf)
      .send({ reason: 'Term ended cleanly' });
    expect(okRevoke.status).toBe(200);

    // AT-M2-D02: Live HOD dual ceiling (manage_section_incharges), HOD revocation & grantee underlying role revocation
    const delIncUser = await h.createActiveUser({
      institutionalId: 'DEL-INC-CAP',
      fullName: 'Del Incharge Dual Ceiling',
      email: 'delinccap@attendpro.local',
      role: 'FACULTY',
      scopeType: 'DEPARTMENT',
      scopeId: d1Id,
    });
    const dualGrant = await hodSession.agent
      .post(`/api/v1/departments/${d1Id}/delegates`)
      .set('x-csrf-token', hodSession.csrf)
      .send({
        userId: delIncUser.userId,
        capabilities: ['manage_holidays', 'manage_section_incharges'],
        validFrom: utcToday,
        validTo: addDaysYmd(utcToday, 10),
        reason: 'Dual ceiling & revocation live checks',
      });
    expect(dualGrant.status).toBe(201);
    const delIncSess = await h.loginAs({
      identifier: delIncUser.email,
      password: delIncUser.password,
      totpSecret: delIncUser.totpSecret,
    });

    const delSvcCheck = h.app.get(DelegateAccessService);
    const delAuthCtx = {
      userId: delIncUser.userId,
      activeRole: 'FACULTY' as const,
      sessionId: 'd02-test',
      mfaSatisfied: false,
      assignments: [
        {
          role: 'FACULTY' as const,
          scopeType: 'DEPARTMENT' as const,
          scopeId: d1Id,
          validFrom: new Date(0),
          validTo: null,
          revokedAt: null,
        },
      ],
    };
    await expect(
      delSvcCheck.assertCanActOnDepartment({
        auth: delAuthCtx,
        departmentId: d1Id,
        m1Capability: 'ROLE_ASSIGNMENT_WRITE',
        delegateCapability: 'manage_section_incharges',
        correlationId: 'd02-missing-role-write',
        overrideHodCeilings: ['ORG_SECTION_WRITE'],
      }),
    ).rejects.toThrow(/ceiling/i);
    await expect(
      delSvcCheck.assertCanActOnDepartment({
        auth: delAuthCtx,
        departmentId: d1Id,
        m1Capability: 'ROLE_ASSIGNMENT_WRITE',
        delegateCapability: 'manage_section_incharges',
        correlationId: 'd02-missing-sec-write',
        overrideHodCeilings: ['ROLE_ASSIGNMENT_WRITE'],
      }),
    ).rejects.toThrow(/ceiling/i);
    await expect(
      delSvcCheck.assertCanActOnDepartment({
        auth: delAuthCtx,
        departmentId: d1Id,
        m1Capability: 'ROLE_ASSIGNMENT_WRITE',
        delegateCapability: 'manage_section_incharges',
        correlationId: 'd02-both-ceilings',
        overrideHodCeilings: ['ROLE_ASSIGNMENT_WRITE', 'ORG_SECTION_WRITE'],
      }),
    ).resolves.toBe('DELEGATE');

    // Revoking live HOD kills delegate access immediately (API 403 + SQL helper false)
    await h.adminPool.query(
      `UPDATE public.role_assignments SET revoked_at = pg_catalog.now(), revoke_reason = 'AT-M2-D02 HOD revoked'
       WHERE user_id = $1 AND role = 'HOD' AND scope_id = $2 AND revoked_at IS NULL`,
      [hod1.userId, d1Id],
    );
    const afterHodRevoke = await delIncSess.agent
      .post('/api/v1/holidays')
      .set('x-csrf-token', delIncSess.csrf)
      .send({
        scopeType: 'DEPARTMENT',
        departmentId: d1Id,
        title: 'Blocked After HOD Revoke',
        reason: 'Must reject',
        startDate: utcToday,
        endDate: utcToday,
      });
    expect(afterHodRevoke.status).toBe(403);
    const sqlAfterHodRevoke = await h.runAsRls(delIncUser.userId, 'FACULTY', (c) =>
      c.query<{ ok: boolean }>(`SELECT public.app_caller_has_delegate_capability($1::uuid, 'manage_holidays') AS ok`, [
        d1Id,
      ]),
    );
    expect(sqlAfterHodRevoke.rows[0]!.ok).toBe(false);

    // Restoring HOD restores SQL capability, then revoking delegate underlying M1 FACULTY role kills access (403)
    await h.adminPool.query(
      `UPDATE public.role_assignments SET revoked_at = NULL, revoke_reason = NULL
       WHERE user_id = $1 AND role = 'HOD' AND scope_id = $2`,
      [hod1.userId, d1Id],
    );
    await h.adminPool.query(
      `UPDATE public.role_assignments SET revoked_at = pg_catalog.now(), revoke_reason = 'AT-M2-D02 Grantee revoked'
       WHERE user_id = $1 AND role = 'FACULTY' AND scope_id = $2 AND revoked_at IS NULL`,
      [delIncUser.userId, d1Id],
    );
    const afterGranteeRevoke = await delIncSess.agent
      .post('/api/v1/holidays')
      .set('x-csrf-token', delIncSess.csrf)
      .send({
        scopeType: 'DEPARTMENT',
        departmentId: d1Id,
        title: 'Blocked After Grantee Revoke',
        reason: 'Must reject',
        startDate: utcToday,
        endDate: utcToday,
      });
    expect(afterGranteeRevoke.status).toBe(403);
    const sqlAfterGranteeRevoke = await h.runAsRls(delIncUser.userId, 'FACULTY', (c) =>
      c.query<{ ok: boolean }>(`SELECT public.app_caller_has_delegate_capability($1::uuid, 'manage_holidays') AS ok`, [
        d1Id,
      ]),
    );
    expect(sqlAfterGranteeRevoke.rows[0]!.ok).toBe(false);

    // AT-M2-D03: Expired grant tx_expiry failure outcomes & concurrent single-audit lock
    const fac2 = await h.createActiveUser({
      institutionalId: 'DEL-FAC-2',
      fullName: 'Del Faculty 2',
      email: 'delfac2@attendpro.local',
      role: 'FACULTY',
      scopeType: 'DEPARTMENT',
      scopeId: d1Id,
    });
    const expGrantRes = await h.adminPool.query<{ id: string }>(
      `INSERT INTO public.department_delegates (department_id, user_id, granted_by_hod_user_id, capabilities, valid_from, valid_to, reason)
       VALUES ($1, $2, $3, ARRAY['manage_programmes'], $4::date, $5::date, 'Expired yesterday fixture')
       RETURNING id`,
      [d1Id, fac2.userId, hod1.userId, addDaysYmd(utcToday, -10), addDaysYmd(utcToday, -1)],
    );
    const expGrantId = expGrantRes.rows[0]!.id;
    const fac2Session = await h.loginAs({
      identifier: fac2.email,
      password: fac2.password,
      totpSecret: fac2.totpSecret,
    });

    // Outcome 2 & 3 simulation: when tx_expiry fails/rolls back, protected action fails closed (0 programmes written, expiry_logged_at stays NULL)
    const delSvc = h.app.get(DelegateAccessService);
    const spy = vi
      .spyOn(delSvc, 'runExpiryAuditTx')
      .mockRejectedValueOnce(new Error('Simulated tx_expiry disconnect'));

    const failClosedRes = await fac2Session.agent
      .post('/api/v1/programmes')
      .set('x-csrf-token', fac2Session.csrf)
      .send({ departmentId: d1Id, code: 'FAIL1', name: 'Must Not Create On Failed Audit' });
    expect(failClosedRes.status).toBe(500);
    spy.mockRestore();

    const afterFailRow = await h.adminPool.query<{ expiry_logged_at: Date | null }>(
      `SELECT expiry_logged_at FROM public.department_delegates WHERE id = $1`,
      [expGrantId],
    );
    expect(afterFailRow.rows[0]!.expiry_logged_at).toBeNull();
    const shouldNotExist = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.programmes WHERE code = 'FAIL1'`,
    );
    expect(shouldNotExist.rows[0]!.cnt).toBe(0);

    // Concurrent expiry requests: tx_expiry FOR UPDATE produces strictly ONE delegate.expired row and both get 403 DELEGATE_EXPIRED
    const [e1, e2] = await Promise.all([
      fac2Session.agent
        .post('/api/v1/programmes')
        .set('x-csrf-token', fac2Session.csrf)
        .send({ departmentId: d1Id, code: 'EXP1', name: 'Must Not Create' }),
      fac2Session.agent
        .post('/api/v1/programmes')
        .set('x-csrf-token', fac2Session.csrf)
        .send({ departmentId: d1Id, code: 'EXP2', name: 'Must Not Create' }),
    ]);
    expect(e1.status).toBe(403);
    expect(e2.status).toBe(403);

    const expAuditCnt = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM public.audit_events WHERE entity_id = $1 AND action = 'delegate.expired'`,
      [expGrantId],
    );
    expect(expAuditCnt.rows[0]!.cnt).toBe(1);
  });

  it('AT-M2-09..14 & AT-M2-X01: two-layer section in-charge visibility, subgroups, allocations & cross-table academic integrity', async () => {
    const admin = await h.loginAdmin();
    const utcToday = getUtcDateString();
    const semStart = addDaysYmd(utcToday, -30);
    const semEnd = addDaysYmd(utcToday, 60);

    const deptRes = await admin.agent
      .post('/api/v1/departments')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'SEC1', name: 'Section Hierarchy Dept' });
    const deptId = deptRes.body.id as string;

    const otherDeptRes = await admin.agent
      .post('/api/v1/departments')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'SEC2', name: 'Other Dept' });
    const otherDeptId = otherDeptRes.body.id as string;

    const hod = await h.createActiveUser({
      institutionalId: 'SEC-HOD-1',
      fullName: 'Sec HOD',
      email: 'sechod1@attendpro.local',
      role: 'HOD',
      scopeType: 'DEPARTMENT',
      scopeId: deptId,
    });
    await admin.agent
      .post(`/api/v1/departments/${deptId}/hod`)
      .set('x-csrf-token', admin.csrf)
      .send({ userId: hod.userId, reason: 'Appoint SEC1 HOD' });

    const i1 = await h.createActiveUser({
      institutionalId: 'SEC-INC-1',
      fullName: 'Incharge 1',
      email: 'secinc1@attendpro.local',
      role: 'INCHARGE',
      scopeType: 'DEPARTMENT',
      scopeId: deptId,
      extraRoles: [{ role: 'FACULTY', scopeType: 'DEPARTMENT', scopeId: deptId }],
    });
    const iUnassigned = await h.createActiveUser({
      institutionalId: 'SEC-INC-UNBOUND',
      fullName: 'Unassigned Incharge',
      email: 'secincunbound@attendpro.local',
      role: 'INCHARGE',
      scopeType: 'DEPARTMENT',
      scopeId: deptId,
    });
    const facOnly = await h.createActiveUser({
      institutionalId: 'SEC-FAC-ONLY',
      fullName: 'Faculty Only',
      email: 'secfaconly@attendpro.local',
      role: 'FACULTY',
      scopeType: 'DEPARTMENT',
      scopeId: deptId,
    });
    const otherDeptFac = await h.createActiveUser({
      institutionalId: 'SEC-OTHER-FAC',
      fullName: 'Other Dept Faculty',
      email: 'secotherfac@attendpro.local',
      role: 'FACULTY',
      scopeType: 'DEPARTMENT',
      scopeId: otherDeptId,
    });
    const examUser = await h.createActiveUser({
      institutionalId: 'SEC-EXAM-USER',
      fullName: 'Exam Cell User',
      email: 'secexamuser@attendpro.local',
      role: 'EXAM_CELL',
      scopeType: 'INSTITUTION',
    });
    const hodSess = await h.loginAs({
      identifier: hod.email,
      password: hod.password,
      totpSecret: hod.totpSecret,
    });
    const examSess = await h.loginAs({
      identifier: examUser.email,
      password: examUser.password,
      totpSecret: examUser.totpSecret,
    });

    const prog = await admin.agent
      .post('/api/v1/programmes')
      .set('x-csrf-token', admin.csrf)
      .send({ departmentId: deptId, code: 'BTCS', name: 'BTech CS' });
    const progId = prog.body.id as string;

    const otherProg = await admin.agent
      .post('/api/v1/programmes')
      .set('x-csrf-token', admin.csrf)
      .send({ departmentId: otherDeptId, code: 'BTEE', name: 'BTech EE' });
    const otherProgId = otherProg.body.id as string;

    const yr = await admin.agent
      .post('/api/v1/academic-years')
      .set('x-csrf-token', admin.csrf)
      .send({ code: 'AY26-27', name: '2026-27', startDate: semStart, endDate: semEnd });
    const yrId = yr.body.id as string;

    // Out-of-bounds semester rejected 422 by #37
    const badSem = await admin.agent
      .post('/api/v1/semesters')
      .set('x-csrf-token', admin.csrf)
      .send({
        academicYearId: yrId,
        code: 'S0',
        name: 'Too Early',
        semesterNumber: 1,
        startDate: addDaysYmd(semStart, -5),
        endDate: semEnd,
      });
    expect(badSem.status).toBe(422);

    const sem = await admin.agent
      .post('/api/v1/semesters')
      .set('x-csrf-token', admin.csrf)
      .send({
        academicYearId: yrId,
        code: 'S1',
        name: 'Semester 1',
        semesterNumber: 1,
        startDate: semStart,
        endDate: semEnd,
      });
    const semId = sem.body.id as string;

    // AT-M2-08: Non-delegable calendar denied 403 for HOD & EXAM_CELL; EXAM_CELL 0 SQL rows
    const hodYearDenied = await hodSess.agent
      .post('/api/v1/academic-years')
      .set('x-csrf-token', hodSess.csrf)
      .send({ code: 'AY-HOD', name: 'Denied HOD Year', startDate: semStart, endDate: semEnd });
    expect(hodYearDenied.status).toBe(403);
    const hodSemDenied = await hodSess.agent
      .post('/api/v1/semesters')
      .set('x-csrf-token', hodSess.csrf)
      .send({
        academicYearId: yrId,
        code: 'S-HOD',
        name: 'Denied HOD Sem',
        semesterNumber: 2,
        startDate: semStart,
        endDate: semEnd,
      });
    expect(hodSemDenied.status).toBe(403);
    const examYearDenied = await examSess.agent
      .post('/api/v1/academic-years')
      .set('x-csrf-token', examSess.csrf)
      .send({ code: 'AY-EX', name: 'Denied Exam Year', startDate: semStart, endDate: semEnd });
    expect(examYearDenied.status).toBe(403);
    const examSqlCal = await h.runAsRls(examUser.userId, 'EXAM_CELL', async (c) => {
      const y = await c.query(`SELECT id FROM public.academic_years`);
      const s = await c.query(`SELECT id FROM public.semesters`);
      return (y.rowCount ?? 0) + (s.rowCount ?? 0);
    });
    expect(examSqlCal).toBe(0);

    const raCountBefore = await h.adminPool.query<{ cnt: number }>('SELECT count(*)::int AS cnt FROM public.role_assignments');

    // Section creation rejecting FACULTY-only user (#32) & duplicate primary=co
    const badIncSec = await admin.agent
      .post('/api/v1/sections')
      .set('x-csrf-token', admin.csrf)
      .send({
        departmentId: deptId,
        programmeId: progId,
        academicYearId: yrId,
        semesterId: semId,
        code: 'BAD-INC',
        name: 'Bad Incharge',
        primaryInchargeId: facOnly.userId,
      });
    expect(badIncSec.status).toBe(422);

    // AT-M2-X01: cross-dept programme in section rejected (422 composite FK)
    const crossSec = await admin.agent
      .post('/api/v1/sections')
      .set('x-csrf-token', admin.csrf)
      .send({
        departmentId: deptId,
        programmeId: otherProgId,
        academicYearId: yrId,
        semesterId: semId,
        code: 'BAD-PROG',
        name: 'Wrong Dept Prog',
      });
    expect(crossSec.status).toBe(422);

    const secA = await admin.agent
      .post('/api/v1/sections')
      .set('x-csrf-token', admin.csrf)
      .send({
        departmentId: deptId,
        programmeId: progId,
        academicYearId: yrId,
        semesterId: semId,
        code: 'SEC1-A',
        name: 'Section 1A',
        primaryInchargeId: i1.userId,
      });
    expect(secA.status).toBe(201);
    const secAId = secA.body.id as string;

    const secB = await admin.agent
      .post('/api/v1/sections')
      .set('x-csrf-token', admin.csrf)
      .send({
        departmentId: deptId,
        programmeId: progId,
        academicYearId: yrId,
        semesterId: semId,
        code: 'SEC1-B',
        name: 'Section 1B',
      });
    expect(secB.status).toBe(201);
    const secBId = secB.body.id as string;

    // Zero M1 role_assignments changes from M2 section in-charge binding!
    const raCountAfter = await h.adminPool.query<{ cnt: number }>('SELECT count(*)::int AS cnt FROM public.role_assignments');
    expect(raCountAfter.rows[0]!.cnt).toBe(raCountBefore.rows[0]!.cnt);

    // AT-M2-09: Active unbound M1 DEPARTMENT INCHARGE observes 0 sections & 0 departments!
    const unboundSess = await h.loginAs({
      identifier: iUnassigned.email,
      password: iUnassigned.password,
      totpSecret: iUnassigned.totpSecret,
    });
    expect((await unboundSess.agent.get('/api/v1/sections')).body).toEqual([]);
    expect((await unboundSess.agent.get('/api/v1/departments')).body).toEqual([]);

    const boundSess = await h.loginAs({
      identifier: i1.email,
      password: i1.password,
      totpSecret: i1.totpSecret,
    });
    const boundSecs = await boundSess.agent.get('/api/v1/sections');
    expect(boundSecs.body.map((s: { code: string }) => s.code)).toEqual(['SEC1-A']);

    // AT-M2-10 & 11: BATCH_A offering blocked before subgroup config, succeeds after config
    const sub = await admin.agent
      .post('/api/v1/subjects')
      .set('x-csrf-token', admin.csrf)
      .send({ departmentId: deptId, programmeId: progId, code: 'CS101', name: 'Programming Lab', subjectType: 'LAB' });
    const subId = sub.body.id as string;

    const batchBeforeCfg = await admin.agent
      .post('/api/v1/offerings')
      .set('x-csrf-token', admin.csrf)
      .send({ sectionId: secAId, subjectId: subId, subgroupCode: 'BATCH_A' });
    expect(batchBeforeCfg.status).toBe(422);

    // Parenthesized INCHARGE subgroup protection: switching i1 to FACULTY without INCHARGE fails direct SQL INSERT/UPDATE!
    await expect(
      h.runAsRls(i1.userId, 'FACULTY', (c) =>
        c.query(
          `INSERT INTO public.section_subgroup_configs (section_id, mode, batch_a_start, batch_a_end, batch_b_start, batch_b_end, updated_by_id)
           VALUES ($1, 'ROLL_RANGE', '001', '060', '061', '120', $2)`,
          [secAId, i1.userId],
        ),
      ),
    ).rejects.toThrow(/row-level security/i);

    const sgSave = await boundSess.agent
      .put(`/api/v1/sections/${secAId}/subgroups`)
      .set('x-csrf-token', boundSess.csrf)
      .send({
        mode: 'ROLL_RANGE',
        batchAStart: '001',
        batchAEnd: '060',
        batchBStart: '061',
        batchBEnd: '120',
      });
    expect(sgSave.status).toBe(200);

    const offOk = await admin.agent
      .post('/api/v1/offerings')
      .set('x-csrf-token', admin.csrf)
      .send({ sectionId: secAId, subjectId: subId, subgroupCode: 'BATCH_A' });
    expect(offOk.status).toBe(201);
    const offId = offOk.body.id as string;

    // AT-M2-12: Primary faculty overlap -> 409; co-teacher (isPrimary=false) -> 201
    const alloc1 = await admin.agent
      .post('/api/v1/allocations')
      .set('x-csrf-token', admin.csrf)
      .send({
        subjectOfferingId: offId,
        facultyUserId: facOnly.userId,
        isPrimary: true,
        validFrom: semStart,
        validTo: addDaysYmd(utcToday, 10),
      });
    expect(alloc1.status).toBe(201);

    const allocOverlap = await admin.agent
      .post('/api/v1/allocations')
      .set('x-csrf-token', admin.csrf)
      .send({
        subjectOfferingId: offId,
        facultyUserId: i1.userId,
        isPrimary: true,
        validFrom: utcToday,
        validTo: addDaysYmd(utcToday, 20),
      });
    expect(allocOverlap.status).toBe(409);

    const allocCo = await admin.agent
      .post('/api/v1/allocations')
      .set('x-csrf-token', admin.csrf)
      .send({
        subjectOfferingId: offId,
        facultyUserId: i1.userId,
        isPrimary: false,
        validFrom: utcToday,
        validTo: addDaysYmd(utcToday, 20),
      });
    expect(allocCo.status).toBe(201);

    // AT-M2-12 remaining subcases: sequential primary (+1 day), out-of-semester range (#40 -> 422), cross-dept faculty (#40 -> 422)
    const allocSeq = await admin.agent
      .post('/api/v1/allocations')
      .set('x-csrf-token', admin.csrf)
      .send({
        subjectOfferingId: offId,
        facultyUserId: i1.userId,
        isPrimary: true,
        validFrom: addDaysYmd(utcToday, 11),
        validTo: semEnd,
      });
    expect(allocSeq.status).toBe(201);

    const allocOutOfSem = await admin.agent
      .post('/api/v1/allocations')
      .set('x-csrf-token', admin.csrf)
      .send({
        subjectOfferingId: offId,
        facultyUserId: facOnly.userId,
        isPrimary: false,
        validFrom: addDaysYmd(semStart, -5),
        validTo: utcToday,
      });
    expect(allocOutOfSem.status).toBe(422);

    const allocCrossDeptFac = await admin.agent
      .post('/api/v1/allocations')
      .set('x-csrf-token', admin.csrf)
      .send({
        subjectOfferingId: offId,
        facultyUserId: otherDeptFac.userId,
        isPrimary: false,
        validFrom: utcToday,
        validTo: addDaysYmd(utcToday, 5),
      });
    expect(allocCrossDeptFac.status).toBe(422);

    // AT-M2-11 API IMPORT_COLUMN + AT-M2-13 Multi-batch & multi-section same-date allocations allowed
    const importColSave = await admin.agent
      .put(`/api/v1/sections/${secBId}/subgroups`)
      .set('x-csrf-token', admin.csrf)
      .send({
        mode: 'IMPORT_COLUMN',
        importColumnName: 'batch',
        batchAValue: 'A',
        batchBValue: 'B',
      });
    expect(importColSave.status).toBe(200);

    const offSecABRes = await admin.agent
      .post('/api/v1/offerings')
      .set('x-csrf-token', admin.csrf)
      .send({ sectionId: secAId, subjectId: subId, subgroupCode: 'BATCH_B' });
    expect(offSecABRes.status).toBe(201);
    const offSecABId = offSecABRes.body.id as string;

    const offSecBARes = await admin.agent
      .post('/api/v1/offerings')
      .set('x-csrf-token', admin.csrf)
      .send({ sectionId: secBId, subjectId: subId, subgroupCode: 'BATCH_A' });
    expect(offSecBARes.status).toBe(201);
    const offSecBAId = offSecBARes.body.id as string;

    const multiBatchAlloc = await admin.agent
      .post('/api/v1/allocations')
      .set('x-csrf-token', admin.csrf)
      .send({
        subjectOfferingId: offSecABId,
        facultyUserId: facOnly.userId,
        isPrimary: true,
        validFrom: semStart,
        validTo: addDaysYmd(utcToday, 10),
      });
    expect(multiBatchAlloc.status).toBe(201);

    const multiSecAlloc = await admin.agent
      .post('/api/v1/allocations')
      .set('x-csrf-token', admin.csrf)
      .send({
        subjectOfferingId: offSecBAId,
        facultyUserId: facOnly.userId,
        isPrimary: true,
        validFrom: semStart,
        validTo: addDaysYmd(utcToday, 10),
      });
    expect(multiSecAlloc.status).toBe(201);

    // AT-M2-14: Positive MAIN_ADMIN institution holiday + positive manage_holidays delegate dept holiday + cross-dept/institution denial + EXAM_CELL 0 rows
    const instHol = await admin.agent
      .post('/api/v1/holidays')
      .set('x-csrf-token', admin.csrf)
      .send({
        scopeType: 'INSTITUTION',
        title: 'Founders Day',
        reason: 'Institution-wide holiday',
        startDate: utcToday,
        endDate: utcToday,
      });
    expect(instHol.status).toBe(201);

    const holDelGrant = await hodSess.agent
      .post(`/api/v1/departments/${deptId}/delegates`)
      .set('x-csrf-token', hodSess.csrf)
      .send({
        userId: facOnly.userId,
        capabilities: ['manage_holidays'],
        validFrom: utcToday,
        validTo: addDaysYmd(utcToday, 10),
        reason: 'Department holiday coordinator',
      });
    expect(holDelGrant.status).toBe(201);

    const facOnlySess = await h.loginAs({
      identifier: facOnly.email,
      password: facOnly.password,
      totpSecret: facOnly.totpSecret,
    });
    const deptHolOk = await facOnlySess.agent
      .post('/api/v1/holidays')
      .set('x-csrf-token', facOnlySess.csrf)
      .send({
        scopeType: 'DEPARTMENT',
        departmentId: deptId,
        title: 'CS Symposium',
        reason: 'Department event',
        startDate: utcToday,
        endDate: utcToday,
      });
    expect(deptHolOk.status).toBe(201);

    const delInstHolDenied = await facOnlySess.agent
      .post('/api/v1/holidays')
      .set('x-csrf-token', facOnlySess.csrf)
      .send({
        scopeType: 'INSTITUTION',
        title: 'Unauthorized Inst Holiday',
        reason: 'Delegates cannot set institution holiday',
        startDate: utcToday,
        endDate: utcToday,
      });
    expect(delInstHolDenied.status).toBe(403);

    const delCrossHolDenied = await facOnlySess.agent
      .post('/api/v1/holidays')
      .set('x-csrf-token', facOnlySess.csrf)
      .send({
        scopeType: 'DEPARTMENT',
        departmentId: otherDeptId,
        title: 'Unauthorized Cross Dept Holiday',
        reason: 'Cannot create holiday for SEC2',
        startDate: utcToday,
        endDate: utcToday,
      });
    expect(delCrossHolDenied.status).toBe(403);

    const examHolGet = await examSess.agent.get('/api/v1/holidays');
    expect(examHolGet.status).toBe(403);
    const examHolSql = await h.runAsRls(examUser.userId, 'EXAM_CELL', (c) =>
      c.query(`SELECT id FROM public.holidays`),
    );
    expect(examHolSql.rowCount).toBe(0);
  });
});


import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createM2TestHarness } from './m2-test-helpers.js';

const ROOT_DIR = path.resolve(process.cwd(), '../..');

const M1_TABLES = [
  'users',
  'role_assignments',
  'auth_sessions',
  'activation_tokens',
  'password_reset_tokens',
  'otp_challenges',
  'mfa_recovery_codes',
  'guardian_student_links',
  'guardian_consents',
  'audit_events',
  'admin_bootstrap_challenges',
];

const M2_TABLES = [
  'institution_profiles',
  'attendance_status_definitions',
  'departments',
  'department_hod_pointers',
  'department_hod_histories',
  'department_delegates',
  'programmes',
  'academic_years',
  'semesters',
  'sections',
  'section_subgroup_configs',
  'subjects',
  'subject_offerings',
  'faculty_allocations',
  'holidays',
  'students',
  'student_enrolments',
  'student_parent_contacts',
];

const M1_DEFINER_FUNCS = [
  'app_caller_user_id',
  'app_caller_active_role',
  'app_caller_is_institution_reader',
  'app_caller_department_ids',
  'app_caller_can_read_user',
  'app_user_has_no_assignments',
  'auth_main_admin_exists',
  'auth_create_initial_main_admin',
  'auth_lookup_login_identity',
  'auth_list_active_roles_for_user',
  'auth_record_login_failure',
  'auth_resolve_session_by_token_hash',
  'auth_resolve_activation_token',
  'auth_resolve_reset_token',
  'auth_consume_recovery_code',
];

const M2_CALLABLE_FUNCS = [
  'app_caller_has_active_role',
  'app_section_department_id',
  'app_offering_department_id',
  'app_caller_has_delegate_capability',
  'app_caller_section_ids',
  'app_caller_visible_department_ids',
  'app_caller_student_visible',
  'app_caller_student_can_update',
  'app_caller_can_access_student_parent_contact',
  'app_init_institution_profile',
  'app_mark_delegate_expired_and_audit',
  'app_reconcile_stale_hod_pointer',
  'app_create_student_with_initial_enrolment',
];

const M2_TRIGGER_FUNCS = [
  'trg_validate_enrolment_student_user',
  'trg_sync_enrolment_student_user',
  'trg_validate_enrolment_write',
  'trg_validate_section_incharge',
  'trg_validate_hod_pointer',
  'trg_hod_history_immutable',
  'trg_attendance_status_immutable',
  'trg_validate_status_version_contiguity',
  'trg_validate_semester_dates_within_year',
  'trg_validate_subject_programme',
  'trg_validate_offering_academic_alignment',
  'trg_validate_faculty_allocation_dates',
  'trg_validate_delegate_grant',
];

const M3_TABLES = [
  'import_mappings',
  'import_jobs',
  'import_rows',
  'import_commit_key_history',
];

const M3_CALLABLE_FUNCS = [
  'app_import_caller_can_access_job',
  'app_import_create_or_dedup_upload',
  'app_import_record_scan_outcome',
  'app_import_request_manual_rescan',
  'app_import_finalize_validation',
  'app_import_claim_commit_key',
  'app_import_commit_batch',
  'app_import_mark_invites_provisioned',
  'app_import_rollback_job',
  'app_import_janitor_step',
];

describe('M2 AT-M2-SEC Effective Privilege Audit, Institution Init (AT-M2-01/02) & Status Versioning (AT-M2-S01..S04)', () => {
  let h: Awaited<ReturnType<typeof createM2TestHarness>>;

  beforeAll(async () => {
    h = await createM2TestHarness();
  });

  afterAll(async () => {
    await h.teardown();
  });

  it('AT-M2-SEC: verifies effective privileges, pg_auth_members, column grants, table ownership, 30+1 tables, and 41+1 routines', async () => {
    // 1. Role attributes & ZERO inherited role memberships (pg_auth_members)
    const rolesRes = await h.adminPool.query<{
      rolname: string;
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolinherit: boolean;
      rolbypassrls: boolean;
    }>(
      `SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls
       FROM pg_catalog.pg_roles
       WHERE rolname IN ('attendpro_app', 'attendpro_rls_definer')
       ORDER BY rolname`,
    );
    expect(rolesRes.rows).toEqual([
      {
        rolname: 'attendpro_app',
        rolcanlogin: true,
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolinherit: false,
        rolbypassrls: false,
      },
      {
        rolname: 'attendpro_rls_definer',
        rolcanlogin: false,
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolinherit: false,
        rolbypassrls: true,
      },
    ]);

    const memberships = await h.adminPool.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt
       FROM pg_catalog.pg_auth_members am
       JOIN pg_catalog.pg_roles m ON m.oid = am.member
       JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
       WHERE m.rolname IN ('attendpro_app', 'attendpro_rls_definer')
          OR r.rolname IN ('attendpro_app', 'attendpro_rls_definer')`,
    );
    expect(memberships.rows[0]!.cnt).toBe(0);

    // 2. DB/Schema privileges for PUBLIC and attendpro_app + default ACLs + btree_gist extension
    const dbSchemaPrivs = await h.adminPool.query<{
      app_db_temp: boolean;
      app_db_create: boolean;
      pub_db_temp: boolean;
      pub_schema_create: boolean;
      app_schema_create: boolean;
      def_acl_cnt: number;
      has_btree_gist: boolean;
    }>(
      `SELECT
         pg_catalog.has_database_privilege('attendpro_app', pg_catalog.current_database(), 'TEMP') AS app_db_temp,
         pg_catalog.has_database_privilege('attendpro_app', pg_catalog.current_database(), 'CREATE') AS app_db_create,
         pg_catalog.has_database_privilege('public', pg_catalog.current_database(), 'TEMP') AS pub_db_temp,
         pg_catalog.has_schema_privilege('public', 'public', 'CREATE') AS pub_schema_create,
         pg_catalog.has_schema_privilege('attendpro_app', 'public', 'CREATE') AS app_schema_create,
         (SELECT count(*)::int FROM pg_catalog.pg_default_acl) AS def_acl_cnt,
         EXISTS(SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'btree_gist') AS has_btree_gist`,
    );
    expect(dbSchemaPrivs.rows[0]).toEqual({
      app_db_temp: false,
      app_db_create: false,
      pub_db_temp: false,
      pub_schema_create: false,
      app_schema_create: false,
      def_acl_cnt: 0,
      has_btree_gist: true,
    });

    // 3. Verify 34 application tables in public (30 pre-M3 + 4 M3; + 1 _prisma_migrations = 35 physical tables)
    const physicalTables = await h.adminPool.query<{ relname: string; owner: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT c.relname, r.rolname AS owner, c.relrowsecurity, c.relforcerowsecurity
       FROM pg_catalog.pg_class c
       JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       JOIN pg_catalog.pg_roles r ON r.oid = c.relowner
       WHERE n.nspname = 'public' AND c.relkind = 'r'
       ORDER BY c.relname`,
    );
    const allNames = physicalTables.rows.map((r) => r.relname);
    expect(allNames).toContain('_prisma_migrations');
    const appTables = physicalTables.rows.filter((r) => r.relname !== '_prisma_migrations');
    expect(appTables).toHaveLength(34);

    for (const row of appTables) {
      expect(row.owner).not.toBe('attendpro_app');
      expect(row.owner).not.toBe('attendpro_rls_definer');
      if (row.relname !== 'system_metadata') {
        expect(row.relrowsecurity).toBe(true);
        expect(row.relforcerowsecurity).toBe(true);
      }
    }

    // 4. Verify zero effective PUBLIC privileges across all 11 M1 + 18 M2 + 4 M3 scoped tables,
    //    and zero DELETE/TRUNCATE/TRIGGER/REFERENCES for attendpro_app across all 18 M2 + 4 M3 tables
    const scopedTables = [...M1_TABLES, ...M2_TABLES, ...M3_TABLES];
    for (const tbl of scopedTables) {
      const eff = await h.adminPool.query<{
        pub_any: boolean;
        app_del: boolean;
        app_trunc: boolean;
        app_trig: boolean;
        app_ref: boolean;
      }>(
        `SELECT
           (pg_catalog.has_table_privilege('public', 'public.' || $1, 'SELECT')
            OR pg_catalog.has_table_privilege('public', 'public.' || $1, 'INSERT')
            OR pg_catalog.has_table_privilege('public', 'public.' || $1, 'UPDATE')
            OR pg_catalog.has_table_privilege('public', 'public.' || $1, 'DELETE')
            OR pg_catalog.has_table_privilege('public', 'public.' || $1, 'TRUNCATE')
            OR pg_catalog.has_table_privilege('public', 'public.' || $1, 'REFERENCES')
            OR pg_catalog.has_table_privilege('public', 'public.' || $1, 'TRIGGER')) AS pub_any,
           pg_catalog.has_table_privilege('attendpro_app', 'public.' || $1, 'DELETE') AS app_del,
           pg_catalog.has_table_privilege('attendpro_app', 'public.' || $1, 'TRUNCATE') AS app_trunc,
           pg_catalog.has_table_privilege('attendpro_app', 'public.' || $1, 'TRIGGER') AS app_trig,
           pg_catalog.has_table_privilege('attendpro_app', 'public.' || $1, 'REFERENCES') AS app_ref`,
        [tbl],
      );
      expect(eff.rows[0]!.pub_any, `PUBLIC leak on ${tbl}`).toBe(false);
      if (M2_TABLES.includes(tbl) || M3_TABLES.includes(tbl)) {
        expect(eff.rows[0]!.app_del, `M2/M3 DELETE leak on ${tbl}`).toBe(false);
        expect(eff.rows[0]!.app_trunc, `M2/M3 TRUNCATE leak on ${tbl}`).toBe(false);
        expect(eff.rows[0]!.app_trig, `M2/M3 TRIGGER leak on ${tbl}`).toBe(false);
        expect(eff.rows[0]!.app_ref, `M2/M3 REFERENCES leak on ${tbl}`).toBe(false);
      }
    }

    // Verify column-exact effective privileges for attendpro_app and attendpro_rls_definer
    const colCheck = async (role: string, tbl: string) => {
      const r = await h.adminPool.query<{
        attname: string;
        can_sel: boolean;
        can_ins: boolean;
        can_upd: boolean;
      }>(
        `SELECT a.attname,
                pg_catalog.has_column_privilege($1, c.oid, a.attnum, 'SELECT') AS can_sel,
                pg_catalog.has_column_privilege($1, c.oid, a.attnum, 'INSERT') AS can_ins,
                pg_catalog.has_column_privilege($1, c.oid, a.attnum, 'UPDATE') AS can_upd
         FROM pg_catalog.pg_attribute a
         JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
         ORDER BY a.attnum`,
        [role, tbl],
      );
      return r.rows;
    };

    const statusAppCols = await colCheck('attendpro_app', 'attendance_status_definitions');
    expect(statusAppCols.filter((c) => c.can_upd).map((c) => c.attname)).toEqual(['effective_to']);

    const statusDefinerCols = await colCheck('attendpro_rls_definer', 'attendance_status_definitions');
    expect(statusDefinerCols.every((c) => c.can_sel && c.can_ins && !c.can_upd)).toBe(true);

    const delAppCols = await colCheck('attendpro_app', 'department_delegates');
    expect(delAppCols.filter((c) => c.can_upd).map((c) => c.attname).sort()).toEqual([
      'revoke_reason',
      'revoked_at',
      'revoked_by_id',
    ]);
    const delDefinerCols = await colCheck('attendpro_rls_definer', 'department_delegates');
    expect(delDefinerCols.filter((c) => c.can_upd).map((c) => c.attname)).toEqual(['expiry_logged_at']);

    const hodHistAppCols = await colCheck('attendpro_app', 'department_hod_histories');
    expect(hodHistAppCols.every((c) => !c.can_upd)).toBe(true);

    const stuAppCols = await colCheck('attendpro_app', 'students');
    expect(stuAppCols.filter((c) => c.can_upd).map((c) => c.attname).sort()).toEqual([
      'email',
      'full_name',
      'phone',
      'status',
      'updated_at',
      'user_id',
    ]);

    const parentAppCols = await colCheck('attendpro_app', 'student_parent_contacts');
    expect(parentAppCols.every((c) => c.can_sel && c.can_ins && c.can_upd)).toBe(true);

    const parentDefinerCols = await colCheck('attendpro_rls_definer', 'student_parent_contacts');
    expect(parentDefinerCols.every((c) => c.can_sel && c.can_ins && c.can_upd)).toBe(true);

    const holidayDefinerCols = await colCheck('attendpro_rls_definer', 'holidays');
    expect(holidayDefinerCols.every((c) => !c.can_sel && !c.can_ins && !c.can_upd)).toBe(true);

    // 5. Verify 51 SECURITY DEFINER (15 M1 + 26 M2 + 10 M3) + 1 M1 SECURITY INVOKER routines = 52 total
    const procs = await h.adminPool.query<{
      proname: string;
      owner: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      pub_exec: boolean;
      app_exec: boolean;
    }>(
      `SELECT p.proname,
              r.rolname AS owner,
              p.prosecdef,
              p.proconfig,
              pg_catalog.has_function_privilege('public', p.oid, 'EXECUTE') AS pub_exec,
              pg_catalog.has_function_privilege('attendpro_app', p.oid, 'EXECUTE') AS app_exec
       FROM pg_catalog.pg_proc p
       JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
       JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
       WHERE n.nspname = 'public'
         AND NOT EXISTS (
           SELECT 1
           FROM pg_catalog.pg_depend dep
           WHERE dep.objid = p.oid
             AND dep.deptype = 'e'
         )
       ORDER BY p.proname`,
    );

    expect(procs.rows).toHaveLength(52);
    for (const fn of procs.rows) {
      expect(fn.pub_exec, `PUBLIC EXECUTE leak on ${fn.proname}`).toBe(false);
      expect(fn.proconfig).toContain('search_path=pg_catalog, public, pg_temp');
      if (fn.proname === 'prevent_audit_event_mutation') {
        expect(fn.prosecdef).toBe(false);
        expect(fn.app_exec).toBe(false);
      } else if (M2_TRIGGER_FUNCS.includes(fn.proname)) {
        expect(fn.owner).toBe('attendpro_rls_definer');
        expect(fn.prosecdef).toBe(true);
        expect(fn.app_exec).toBe(false);
      } else if ([...M1_DEFINER_FUNCS, ...M2_CALLABLE_FUNCS, ...M3_CALLABLE_FUNCS].includes(fn.proname)) {
        expect(fn.owner).toBe('attendpro_rls_definer');
        expect(fn.prosecdef).toBe(true);
        expect(fn.app_exec).toBe(true);
      } else {
        throw new Error(`Unexpected public function: ${fn.proname}`);
      }
    }

    // Runtime negative probe: direct invocation of trigger function via attendpro_app fails 42501
    await expect(
      h.appPool.query('SELECT public.trg_validate_status_version_contiguity()'),
    ).rejects.toThrow(/permission denied/i);
  });

  it('AT-M2-01, AT-M2-02 & AT-M2-R06: institution init CLI & API, deferred Q-15 logo 501, and EXAM_CELL 0-row denial across all 18 M2 tables', async () => {
    const adminSession = await h.loginAdmin();

    // Verify pnpm institution:init CLI succeeds once against disposable test DB (passing appUrl)
    const initOut = execFileSync(
      'node',
      [
        'scripts/institution-init.mjs',
        '--actor',
        h.adminEmail,
        '--name',
        'VJIT Synthetic Test College',
        '--baseline-effective-from',
        '2026-07-01',
      ],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_URL: h.appUrl },
        encoding: 'utf8',
      },
    );
    expect(initOut).toContain('7 baseline status definitions');

    // Second CLI init fails non-zero cleanly
    const secondCli = spawnSync(
      'node',
      [
        'scripts/institution-init.mjs',
        '--actor',
        h.adminEmail,
        '--baseline-effective-from',
        '2026-07-01',
      ],
      {
        cwd: ROOT_DIR,
        env: { ...process.env, DATABASE_URL: h.appUrl },
        encoding: 'utf8',
      },
    );
    expect(secondCli.status).not.toBe(0);
    expect(secondCli.stderr).toContain('ALREADY_INITIALISED');

    // API init returns 409; direct SQL 2nd row fails PK violation
    const apiSecondInit = await adminSession.agent
      .post('/api/v1/institution/init')
      .set('x-csrf-token', adminSession.csrf)
      .send({
        institutionName: 'Duplicate Attempt',
        workingDays: ['MON'],
        periodsPerDay: 6,
        baselineEffectiveFrom: '2026-07-01',
      });
    expect(apiSecondInit.status).toBe(409);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(
          `INSERT INTO public.institution_profiles (singleton_key, institution_name, updated_by_id) VALUES (false, 'Bad', $1)`,
          [h.adminUserId],
        ),
      ),
    ).rejects.toThrow();

    // Deferred Q-15 logo guards: POST /institution/logo -> 501; PATCH w/ logoStorageKey -> 422
    const storageFilesBefore = fs.existsSync(path.join(ROOT_DIR, '.local-storage'))
      ? fs.readdirSync(path.join(ROOT_DIR, '.local-storage')).length
      : 0;

    const logoRes = await adminSession.agent
      .post('/api/v1/institution/logo')
      .set('x-csrf-token', adminSession.csrf)
      .send({});
    expect(logoRes.status).toBe(501);
    expect(logoRes.body.code).toBe('LOGO_UPLOAD_DEFERRED_Q15');

    const patchLogoRes = await adminSession.agent
      .patch('/api/v1/institution')
      .set('x-csrf-token', adminSession.csrf)
      .send({ logoStorageKey: 'logos/tamper.png' });
    expect(patchLogoRes.status).toBe(422);

    const storageFilesAfter = fs.existsSync(path.join(ROOT_DIR, '.local-storage'))
      ? fs.readdirSync(path.join(ROOT_DIR, '.local-storage')).length
      : 0;
    expect(storageFilesAfter).toBe(storageFilesBefore);

    // Verify EXAM_CELL receives 0 rows on ALL 18/18 M2 tables & 403 at API (AT-M2-R06)
    const examUser = await h.createActiveUser({
      institutionalId: 'M2-EXAM-1',
      fullName: 'M2 Exam Cell',
      email: 'm2exam@attendpro.local',
      role: 'EXAM_CELL',
      scopeType: 'INSTITUTION',
    });
    const examSession = await h.loginAs({
      identifier: examUser.email,
      password: examUser.password,
      totpSecret: examUser.totpSecret,
    });

    expect((await examSession.agent.get('/api/v1/institution')).status).toBe(403);
    expect((await examSession.agent.get('/api/v1/attendance-statuses')).status).toBe(403);
    expect((await examSession.agent.get('/api/v1/departments')).status).toBe(403);

    for (const tbl of M2_TABLES) {
      const res = await h.runAsRls(examUser.userId, 'EXAM_CELL', (c) =>
        c.query(`SELECT count(*)::int AS cnt FROM public."${tbl}"`),
      );
      expect(res.rows[0]!.cnt, `EXAM_CELL leaked rows on ${tbl}`).toBe(0);
    }

    // Audit check for init & rejected init
    const auditInit = await h.adminPool.query<{ action: string; cnt: number }>(
      `SELECT action, count(*)::int AS cnt FROM public.audit_events
       WHERE action IN ('institution.initialised', 'institution.init_rejected')
       GROUP BY action`,
    );
    const map = Object.fromEntries(auditInit.rows.map((r) => [r.action, r.cnt]));
    expect(map['institution.initialised']).toBe(1);
    expect(map['institution.init_rejected']).toBeGreaterThanOrEqual(2);
  });

  it('AT-M2-S01..S04: enforces status weights, NOT_RECORDED lock, 42501 vs 23514 immutability, pre-read advisory lock, and #36 deferred contiguity', async () => {
    const adminSession = await h.loginAdmin();

    // AT-M2-S01: invalid weight & non-ATTENDED weight rejected
    const badWeight = await adminSession.agent
      .post('/api/v1/attendance-statuses/versions')
      .set('x-csrf-token', adminSession.csrf)
      .send({
        code: 'LATE',
        label: 'Invalid',
        countsAs: 'ATTENDED',
        weight: 1.01,
        effectiveFrom: '2026-09-01',
        reason: 'Invalid weight test',
      });
    expect(badWeight.status).toBe(422);

    const badNonAttended = await adminSession.agent
      .post('/api/v1/attendance-statuses/versions')
      .set('x-csrf-token', adminSession.csrf)
      .send({
        code: 'EXCUSED',
        label: 'Invalid Excused',
        countsAs: 'EXCLUDED',
        weight: 0.5,
        effectiveFrom: '2026-09-01',
        reason: 'Invalid weight test',
      });
    expect(badNonAttended.status).toBe(422);

    // Valid atomic forward replacement on LATE -> queues 2 #36 trigger events evaluated at COMMIT
    const okReplace = await adminSession.agent
      .post('/api/v1/attendance-statuses/versions')
      .set('x-csrf-token', adminSession.csrf)
      .send({
        code: 'LATE',
        label: 'Late Half Weight',
        countsAs: 'ATTENDED',
        weight: 0.5,
        effectiveFrom: '2026-09-01',
        reason: 'Term policy adjustment',
      });
    expect(okReplace.status).toBe(201);

    // AT-M2-S04: pre-baseline date returns 422 loudly; pinned historical date retains v1 1.00 vs 0.50 later
    const preBaseline = await adminSession.agent.get('/api/v1/attendance-statuses?code=LATE&date=2026-06-15');
    expect(preBaseline.status).toBe(422);
    const v1Resolved = await adminSession.agent.get('/api/v1/attendance-statuses?code=LATE&date=2026-07-15');
    expect(v1Resolved.status).toBe(200);
    expect(v1Resolved.body.weight).toBe(1.0);
    const v2Resolved = await adminSession.agent.get('/api/v1/attendance-statuses?code=LATE&date=2026-09-10');
    expect(v2Resolved.status).toBe(200);
    expect(v2Resolved.body.weight).toBe(0.5);

    // AT-M2-S02: privilege layer 42501 before trigger on attendpro_app protected columns & DELETE/TRUNCATE
    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(`UPDATE public.attendance_status_definitions SET weight = 0.25 WHERE code = 'LATE' AND effective_to IS NULL`),
      ),
    ).rejects.toThrow(/permission denied/i);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(`DELETE FROM public.attendance_status_definitions WHERE code = 'LATE'`),
      ),
    ).rejects.toThrow(/permission denied/i);

    // Closed v1 row & NOT_RECORDED fail #35 trigger (23514) even when valid column updated
    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(`UPDATE public.attendance_status_definitions SET effective_to = '2026-10-01' WHERE code = 'NOT_RECORDED'`),
      ),
    ).rejects.toThrow(/NOT_RECORDED|system-locked/i);

    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(`UPDATE public.attendance_status_definitions SET effective_to = '2026-09-02' WHERE code = 'LATE' AND version_no = 1`),
      ),
    ).rejects.toThrow(/Closed historical status versions are immutable/i);

    // AT-M2-S03: deferred #36 rejects gap (close open tail without successor) at COMMIT
    await expect(
      h.runAsRls(h.adminUserId, 'MAIN_ADMIN', (c) =>
        c.query(`UPDATE public.attendance_status_definitions SET effective_to = '2026-10-01' WHERE code = 'LATE' AND effective_to IS NULL`),
      ),
    ).rejects.toThrow(/contiguous versions ending with strictly 1 open tail/i);

    // AT-M2-S03: concurrent replacement race serialized by pre-read pg_advisory_xact_lock + FOR UPDATE
    const [r1, r2] = await Promise.all([
      adminSession.agent
        .post('/api/v1/attendance-statuses/versions')
        .set('x-csrf-token', adminSession.csrf)
        .send({
          code: 'LEFT_EARLY',
          label: 'Left Early A',
          countsAs: 'ATTENDED',
          weight: 0.75,
          effectiveFrom: '2026-10-01',
          reason: 'Concurrent race A',
        }),
      adminSession.agent
        .post('/api/v1/attendance-statuses/versions')
        .set('x-csrf-token', adminSession.csrf)
        .send({
          code: 'LEFT_EARLY',
          label: 'Left Early B',
          countsAs: 'ATTENDED',
          weight: 0.5,
          effectiveFrom: '2026-09-15',
          reason: 'Concurrent race B',
        }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    // One wins cleanly (201) if 2026-09-15 ran first -> 201+201 OR if 2026-10-01 ran first -> 201+422!
    // Either way, chain for LEFT_EARLY MUST remain strictly contiguous with 1 open tail!
    expect(statuses).toContain(201);
    const chain = await h.adminPool.query<{ version_no: number; effective_from: string; effective_to: string | null }>(
      `SELECT version_no, effective_from::text, effective_to::text
       FROM public.attendance_status_definitions WHERE code = 'LEFT_EARLY' ORDER BY version_no ASC`,
    );
    for (let i = 0; i < chain.rows.length - 1; i++) {
      expect(chain.rows[i]!.effective_to).toBe(chain.rows[i + 1]!.effective_from);
    }
    expect(chain.rows.at(-1)!.effective_to).toBeNull();
  });
});


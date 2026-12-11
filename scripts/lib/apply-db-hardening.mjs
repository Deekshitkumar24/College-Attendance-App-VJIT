/**
 * Shared idempotent PostgreSQL hardening step executed after `prisma migrate deploy`
 * in both `scripts/db-migrate.mjs` and disposable `scripts/test-int.mjs`.
 *
 * Preserves M0 (`system_metadata`) and M1 (`11` tables, `15+1` functions) 100% intact,
 * and applies exact least-privilege grants across all `18` M2 tables and `26` M2 routines
 * (`docs/M2_SCHEMA_DESIGN.md §0, §3`).
 */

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

const M2_CALLABLE_SIGNATURES = [
  'public.app_caller_has_active_role(public."Role", public."ScopeType", uuid)',
  'public.app_section_department_id(uuid)',
  'public.app_offering_department_id(uuid)',
  'public.app_caller_has_delegate_capability(uuid, text)',
  'public.app_caller_section_ids()',
  'public.app_caller_visible_department_ids()',
  'public.app_caller_student_visible(uuid)',
  'public.app_caller_student_can_update(uuid)',
  'public.app_caller_can_access_student_parent_contact(uuid)',
  'public.app_init_institution_profile(text, text, text, text, text[], smallint, date)',
  'public.app_mark_delegate_expired_and_audit(uuid)',
  'public.app_reconcile_stale_hod_pointer(uuid, text)',
  'public.app_create_student_with_initial_enrolment(text, text, text, text, text, uuid, text, date, text, text)',
];

const M2_TRIGGER_SIGNATURES = [
  'public.trg_validate_enrolment_student_user()',
  'public.trg_sync_enrolment_student_user()',
  'public.trg_validate_enrolment_write()',
  'public.trg_validate_section_incharge()',
  'public.trg_validate_hod_pointer()',
  'public.trg_hod_history_immutable()',
  'public.trg_attendance_status_immutable()',
  'public.trg_validate_status_version_contiguity()',
  'public.trg_validate_semester_dates_within_year()',
  'public.trg_validate_subject_programme()',
  'public.trg_validate_offering_academic_alignment()',
  'public.trg_validate_faculty_allocation_dates()',
  'public.trg_validate_delegate_grant()',
];

const M3_TABLES = [
  'import_mappings',
  'import_jobs',
  'import_rows',
  'import_commit_key_history',
];

const M3_CALLABLE_SIGNATURES = [
  'public.app_import_caller_can_access_job(uuid)',
  'public.app_import_create_or_dedup_upload(uuid, uuid, uuid, text, text, text, text, text, text)',
  'public.app_import_record_scan_outcome(uuid, text, text, text, text)',
  'public.app_import_request_manual_rescan(uuid, text)',
  'public.app_import_finalize_validation(uuid, text, text, text, text, jsonb, boolean, text, text)',
  'public.app_import_claim_commit_key(uuid, text, text, integer)',
  'public.app_import_commit_batch(uuid, text, uuid[], text)',
  'public.app_import_mark_invites_provisioned(uuid, text, jsonb, text)',
  'public.app_import_rollback_job(uuid, text, text)',
  'public.app_import_janitor_step(uuid, text, jsonb, text)',
];

const M1_DEFINER_SIGNATURES = [
  'public.app_caller_user_id()',
  'public.app_caller_active_role()',
  'public.app_caller_is_institution_reader()',
  'public.app_caller_department_ids()',
  'public.app_caller_can_read_user(uuid)',
  'public.app_user_has_no_assignments(uuid)',
  'public.auth_main_admin_exists()',
  'public.auth_create_initial_main_admin(text, text, text, text, text, text, text, text[])',
  'public.auth_lookup_login_identity(text)',
  'public.auth_list_active_roles_for_user(uuid)',
  'public.auth_record_login_failure(uuid, integer, integer)',
  'public.auth_resolve_session_by_token_hash(text)',
  'public.auth_resolve_activation_token(text)',
  'public.auth_resolve_reset_token(text)',
  'public.auth_consume_recovery_code(uuid, text)',
];

export async function applyPostMigrationHardening(dbClient, { appUser, dbName }) {
  // 1. Database & schema level hardening
  await dbClient.query(
    `REVOKE CREATE ON SCHEMA public FROM PUBLIC, "${appUser}", "attendpro_rls_definer"`,
  );
  await dbClient.query(
    `REVOKE TEMP ON DATABASE "${dbName}" FROM PUBLIC, "${appUser}", "attendpro_rls_definer"`,
  );
  await dbClient.query(`GRANT USAGE ON SCHEMA public TO "${appUser}", "attendpro_rls_definer"`);
  await dbClient.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${appUser}"`);

  // 2. Preserve M0 + M1 table privileges identically
  await dbClient.query(
    `DO $$ BEGIN IF to_regclass('public.system_metadata') IS NOT NULL THEN GRANT SELECT, INSERT, UPDATE, DELETE ON public.system_metadata TO "${appUser}"; END IF; END $$;`,
  );

  for (const tbl of M1_TABLES) {
    if (tbl === 'admin_bootstrap_challenges') {
      await dbClient.query(
        `DO $$ BEGIN IF to_regclass('public.admin_bootstrap_challenges') IS NOT NULL THEN REVOKE ALL ON public.admin_bootstrap_challenges FROM PUBLIC, "${appUser}"; END IF; END $$;`,
      );
    } else if (tbl === 'audit_events') {
      await dbClient.query(
        `DO $$ BEGIN IF to_regclass('public.audit_events') IS NOT NULL THEN REVOKE ALL ON public.audit_events FROM PUBLIC, "${appUser}"; GRANT SELECT, INSERT ON public.audit_events TO "${appUser}"; REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_events FROM PUBLIC, "${appUser}", "attendpro_rls_definer"; END IF; END $$;`,
      );
    } else {
      await dbClient.query(
        `DO $$ BEGIN IF to_regclass('public.${tbl}') IS NOT NULL THEN REVOKE ALL ON public.${tbl} FROM PUBLIC; GRANT SELECT, INSERT, UPDATE, DELETE ON public.${tbl} TO "${appUser}"; END IF; END $$;`,
      );
    }
  }

  // 3. Apply M2 exact least-privilege table & column grants (only if M2 tables exist)
  for (const tbl of M2_TABLES) {
    await dbClient.query(
      `DO $$ BEGIN
         IF to_regclass('public.${tbl}') IS NOT NULL THEN
           REVOKE ALL ON public.${tbl} FROM PUBLIC, "${appUser}";
           REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.${tbl} FROM PUBLIC, "${appUser}", "attendpro_rls_definer";
         END IF;
       END $$;`,
    );
  }

  // M2 table-specific grants for attendpro_app
  const m2StandardTables = [
    'institution_profiles',
    'departments',
    'department_hod_pointers',
    'programmes',
    'academic_years',
    'semesters',
    'sections',
    'section_subgroup_configs',
    'subjects',
    'subject_offerings',
    'faculty_allocations',
    'holidays',
    'student_enrolments',
    'student_parent_contacts',
  ];

  for (const tbl of m2StandardTables) {
    await dbClient.query(
      `DO $$ BEGIN IF to_regclass('public.${tbl}') IS NOT NULL THEN GRANT SELECT, INSERT, UPDATE ON public.${tbl} TO "${appUser}"; END IF; END $$;`,
    );
  }

  await dbClient.query(
    `DO $$ BEGIN IF to_regclass('public.department_hod_histories') IS NOT NULL THEN GRANT SELECT, INSERT ON public.department_hod_histories TO "${appUser}"; END IF; END $$;`,
  );
  await dbClient.query(
    `DO $$ BEGIN IF to_regclass('public.attendance_status_definitions') IS NOT NULL THEN GRANT SELECT, INSERT, UPDATE ("effective_to") ON public.attendance_status_definitions TO "${appUser}"; END IF; END $$;`,
  );
  await dbClient.query(
    `DO $$ BEGIN IF to_regclass('public.department_delegates') IS NOT NULL THEN GRANT SELECT, INSERT, UPDATE ("revoked_at", "revoked_by_id", "revoke_reason") ON public.department_delegates TO "${appUser}"; END IF; END $$;`,
  );
  await dbClient.query(
    `DO $$ BEGIN IF to_regclass('public.students') IS NOT NULL THEN GRANT SELECT, INSERT, UPDATE ("user_id", "full_name", "email", "phone", "status", "updated_at") ON public.students TO "${appUser}"; END IF; END $$;`,
  );

  // 4. Function EXECUTE permissions: preserve M1 + strict M2 split (#16-#28 allowed, #29-#41 revoked)
  for (const sig of [...M1_DEFINER_SIGNATURES, ...M2_CALLABLE_SIGNATURES]) {
    await dbClient.query(
      `DO $$ BEGIN IF to_regprocedure('${sig}') IS NOT NULL THEN REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC; GRANT EXECUTE ON FUNCTION ${sig} TO "${appUser}"; END IF; END $$;`,
    );
  }

  await dbClient.query(
    `DO $$ BEGIN IF to_regprocedure('public.prevent_audit_event_mutation()') IS NOT NULL THEN REVOKE EXECUTE ON FUNCTION public.prevent_audit_event_mutation() FROM PUBLIC, "${appUser}"; END IF; END $$;`,
  );

  for (const sig of M2_TRIGGER_SIGNATURES) {
    await dbClient.query(
      `DO $$ BEGIN IF to_regprocedure('${sig}') IS NOT NULL THEN REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC, "${appUser}"; END IF; END $$;`,
    );
  }

  // 5. Apply M3 exact least-privilege table & routine grants (only if M3 tables exist)
  for (const tbl of M3_TABLES) {
    await dbClient.query(
      `DO $$ BEGIN
         IF to_regclass('public.${tbl}') IS NOT NULL THEN
           REVOKE ALL ON public.${tbl} FROM PUBLIC, "${appUser}";
           REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.${tbl} FROM PUBLIC, "${appUser}", "attendpro_rls_definer";
         END IF;
       END $$;`,
    );
  }

  await dbClient.query(
    `DO $$ BEGIN IF to_regclass('public.import_jobs') IS NOT NULL THEN GRANT SELECT ON public.import_jobs TO "${appUser}"; END IF; END $$;`,
  );
  await dbClient.query(
    `DO $$ BEGIN IF to_regclass('public.import_rows') IS NOT NULL THEN GRANT SELECT ON public.import_rows TO "${appUser}"; END IF; END $$;`,
  );
  await dbClient.query(
    `DO $$ BEGIN IF to_regclass('public.import_commit_key_history') IS NOT NULL THEN GRANT SELECT ON public.import_commit_key_history TO "${appUser}"; END IF; END $$;`,
  );
  await dbClient.query(
    `DO $$ BEGIN IF to_regclass('public.import_mappings') IS NOT NULL THEN GRANT SELECT, INSERT, UPDATE ("template_name", "mapping_version", "column_map_json", "archived_at", "updated_by_user_id", "updated_at") ON public.import_mappings TO "${appUser}"; END IF; END $$;`,
  );

  // M3 attendpro_rls_definer minimal privileges on M3 tables & M3-created entity cleanup (never granted to attendpro_app)
  await dbClient.query(
    `DO $$ BEGIN
       IF to_regclass('public.import_jobs') IS NOT NULL THEN
         GRANT SELECT, INSERT, UPDATE ON public.import_jobs, public.import_rows TO "attendpro_rls_definer";
         GRANT SELECT ON public.import_mappings, public.departments, public.sections, public.department_delegates TO "attendpro_rls_definer";
         GRANT SELECT, INSERT ON public.import_commit_key_history TO "attendpro_rls_definer";
         GRANT SELECT, INSERT, UPDATE, DELETE ON public.students, public.student_enrolments, public.student_parent_contacts TO "attendpro_rls_definer";
       END IF;
     END $$;`,
  );

  for (const sig of M3_CALLABLE_SIGNATURES) {
    await dbClient.query(
      `DO $$ BEGIN IF to_regprocedure('${sig}') IS NOT NULL THEN REVOKE ALL ON FUNCTION ${sig} FROM PUBLIC; GRANT EXECUTE ON FUNCTION ${sig} TO "${appUser}"; END IF; END $$;`,
    );
  }
}

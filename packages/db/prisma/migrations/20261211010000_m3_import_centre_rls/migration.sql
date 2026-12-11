-- M3 Excel & CSV Student Roster Import Centre Migration (`PLAN-M3 APPROVED`)
-- Preserves M0 (1 table), M1 (11 tables, 15+1 routines), and M2 (18 tables, 26 routines) unmodified.
-- Adds 4 M3 tables (#31-#34) and 10 M3 SECURITY DEFINER routines (#42-#51) owned by attendpro_rls_definer.

CREATE TYPE "ImportJobStatus" AS ENUM (
  'UPLOADED',
  'SCANNING',
  'SCAN_UNAVAILABLE_RETRYABLE',
  'SCAN_RETRY_EXHAUSTED',
  'VALIDATING',
  'VALIDATED',
  'QUEUED',
  'COMMITTING',
  'COMPLETED',
  'PARTIAL_FAILED',
  'PARTIAL_FINALIZED',
  'FAILED_COMMIT_RETRYABLE',
  'FAILED_PERMANENT',
  'ROLLED_BACK',
  'CLEANED_UP'
);

CREATE TYPE "ImportScanStatus" AS ENUM (
  'SCAN_PENDING',
  'SCAN_PASSED',
  'SCAN_FAILED',
  'SCAN_UNAVAILABLE'
);

CREATE TYPE "ImportRowActionKind" AS ENUM (
  'CREATE',
  'UPDATE',
  'NOOP',
  'REJECTED'
);

CREATE TYPE "ImportRowCommitOutcome" AS ENUM (
  'PENDING',
  'APPLIED_CREATE',
  'APPLIED_UPDATE',
  'SKIPPED_NOOP',
  'FAILED_ROW',
  'EXPIRED_UNCOMMITTED',
  'ROLLED_BACK'
);

-- #33 import_mappings
CREATE TABLE public.import_mappings (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  department_id UUID REFERENCES public.departments(id),
  section_id UUID REFERENCES public.sections(id),
  template_name TEXT NOT NULL,
  source_signature TEXT,
  mapping_version INTEGER NOT NULL DEFAULT 1 CHECK (mapping_version >= 1),
  column_map_json JSONB NOT NULL,
  created_by_user_id UUID NOT NULL REFERENCES public.users(id),
  updated_by_user_id UUID REFERENCES public.users(id),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX idx_import_mappings_scope
  ON public.import_mappings (department_id, section_id);

CREATE UNIQUE INDEX uq_import_mappings_active_name
  ON public.import_mappings (
    COALESCE(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(section_id, '00000000-0000-0000-0000-000000000000'::uuid),
    pg_catalog.lower(pg_catalog.btrim(template_name))
  )
  WHERE archived_at IS NULL;

-- #31 import_jobs
CREATE TABLE public.import_jobs (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  department_id UUID REFERENCES public.departments(id),
  section_id UUID REFERENCES public.sections(id),
  created_by_user_id UUID NOT NULL REFERENCES public.users(id),
  mapping_id UUID REFERENCES public.import_mappings(id),
  mapping_version INTEGER NOT NULL DEFAULT 1 CHECK (mapping_version >= 1),
  source_filename TEXT NOT NULL,
  source_mime TEXT NOT NULL,
  source_sha256 CHAR(64) NOT NULL,
  source_storage_key TEXT,
  converted_xlsx_storage_key TEXT,
  converted_xlsx_sha256 CHAR(64),
  error_workbook_storage_key TEXT,
  error_workbook_generated_at TIMESTAMPTZ,
  upload_fingerprint CHAR(64) NOT NULL,
  commit_idempotency_key TEXT,
  commit_key_reserved BOOLEAN NOT NULL DEFAULT false,
  commit_key_expires_at TIMESTAMPTZ,
  commit_key_released_at TIMESTAMPTZ,
  status public."ImportJobStatus" NOT NULL DEFAULT 'UPLOADED',
  scan_status public."ImportScanStatus" NOT NULL DEFAULT 'SCAN_PENDING',
  auto_recovery_allowed BOOLEAN NOT NULL DEFAULT false,
  manual_recovery_allowed BOOLEAN NOT NULL DEFAULT false,
  auto_scan_attempts INTEGER NOT NULL DEFAULT 0 CHECK (auto_scan_attempts BETWEEN 0 AND 5),
  manual_rescan_count INTEGER NOT NULL DEFAULT 0 CHECK (manual_rescan_count BETWEEN 0 AND 2),
  scan_trigger_mode TEXT CHECK (scan_trigger_mode IS NULL OR scan_trigger_mode IN ('AUTO', 'MANUAL')),
  last_scan_error_code TEXT,
  last_error_code TEXT,
  last_error_message TEXT,
  sheet_name TEXT,
  header_row_index INTEGER,
  batch_size INTEGER NOT NULL DEFAULT 250 CHECK (batch_size BETWEEN 10 AND 500),
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  create_count INTEGER NOT NULL DEFAULT 0 CHECK (create_count >= 0),
  update_count INTEGER NOT NULL DEFAULT 0 CHECK (update_count >= 0),
  noop_count INTEGER NOT NULL DEFAULT 0 CHECK (noop_count >= 0),
  rejected_count INTEGER NOT NULL DEFAULT 0 CHECK (rejected_count >= 0),
  applied_create_count INTEGER NOT NULL DEFAULT 0 CHECK (applied_create_count >= 0),
  applied_update_count INTEGER NOT NULL DEFAULT 0 CHECK (applied_update_count >= 0),
  rolled_back_row_count INTEGER NOT NULL DEFAULT 0 CHECK (rolled_back_row_count >= 0),
  validated_at TIMESTAMPTZ,
  staging_expires_at TIMESTAMPTZ,
  first_scan_exhausted_at TIMESTAMPTZ,
  scan_exhausted_at TIMESTAMPTZ,
  scan_recovery_deadline_at TIMESTAMPTZ,
  commit_recovery_started_at TIMESTAMPTZ,
  commit_recovery_deadline_at TIMESTAMPTZ,
  first_committed_at TIMESTAMPTZ,
  rollback_deadline_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  failed_permanent_at TIMESTAMPTZ,
  partial_finalized_at TIMESTAMPTZ,
  cleaned_up_at TIMESTAMPTZ,
  rolled_back_at TIMESTAMPTZ,
  rolled_back_by_user_id UUID REFERENCES public.users(id),
  rollback_reason TEXT,
  source_blob_expires_at TIMESTAMPTZ,
  error_workbook_expires_at TIMESTAMPTZ,
  source_blob_purged_at TIMESTAMPTZ,
  converted_xlsx_purged_at TIMESTAMPTZ,
  error_workbook_purged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT chk_import_jobs_recovery_flags CHECK (
    auto_recovery_allowed = (status IN ('SCAN_UNAVAILABLE_RETRYABLE', 'FAILED_COMMIT_RETRYABLE', 'PARTIAL_FAILED'))
    AND manual_recovery_allowed = (
      status IN ('FAILED_COMMIT_RETRYABLE', 'PARTIAL_FAILED')
      OR (status = 'SCAN_RETRY_EXHAUSTED' AND manual_rescan_count < 2)
    )
  ),
  CONSTRAINT chk_import_jobs_scan_deadline_scope CHECK (
    ((status = 'SCAN_RETRY_EXHAUSTED') = (scan_exhausted_at IS NOT NULL AND scan_recovery_deadline_at IS NOT NULL))
    AND (
      status <> 'SCAN_RETRY_EXHAUSTED'
      OR (
        first_scan_exhausted_at IS NOT NULL
        AND scan_recovery_deadline_at = first_scan_exhausted_at + INTERVAL '24 hours'
        AND manual_rescan_count < 2
      )
    )
  ),
  CONSTRAINT chk_import_jobs_staging_clock CHECK (
    (status NOT IN ('UPLOADED', 'SCAN_UNAVAILABLE_RETRYABLE', 'VALIDATING', 'VALIDATED') OR staging_expires_at IS NOT NULL)
    AND (status <> 'VALIDATED' OR (validated_at IS NOT NULL AND staging_expires_at = validated_at + INTERVAL '7 days'))
  ),
  CONSTRAINT chk_import_jobs_commit_recovery_clock CHECK (
    (status NOT IN ('FAILED_COMMIT_RETRYABLE', 'PARTIAL_FAILED') OR (commit_recovery_started_at IS NOT NULL AND commit_recovery_deadline_at = commit_recovery_started_at + INTERVAL '7 days'))
    AND ((commit_recovery_started_at IS NULL) = (commit_recovery_deadline_at IS NULL))
    AND (commit_recovery_started_at IS NULL OR commit_recovery_deadline_at = commit_recovery_started_at + INTERVAL '7 days')
  ),
  CONSTRAINT chk_import_jobs_commit_key_reservation CHECK (
    (
      NOT commit_key_reserved
      OR (
        commit_idempotency_key IS NOT NULL
        AND status IN ('QUEUED', 'COMMITTING', 'COMPLETED', 'PARTIAL_FAILED', 'FAILED_COMMIT_RETRYABLE')
      )
    )
    AND (
      status NOT IN ('QUEUED', 'COMMITTING', 'PARTIAL_FAILED', 'FAILED_COMMIT_RETRYABLE')
      OR commit_key_reserved = true
    )
    AND (
      status IN ('QUEUED', 'COMMITTING', 'COMPLETED', 'PARTIAL_FAILED', 'FAILED_COMMIT_RETRYABLE')
      OR commit_key_reserved = false
    )
  )
);

CREATE INDEX idx_import_jobs_status_created ON public.import_jobs (status, created_at);
CREATE INDEX idx_import_jobs_scope ON public.import_jobs (department_id, section_id);

CREATE UNIQUE INDEX uq_import_jobs_active_upload_fp
  ON public.import_jobs (upload_fingerprint)
  WHERE status IN (
    'UPLOADED', 'SCANNING', 'SCAN_UNAVAILABLE_RETRYABLE', 'SCAN_RETRY_EXHAUSTED',
    'VALIDATING', 'VALIDATED', 'QUEUED', 'COMMITTING',
    'PARTIAL_FAILED', 'FAILED_COMMIT_RETRYABLE'
  );

CREATE UNIQUE INDEX uq_import_jobs_active_commit_key
  ON public.import_jobs (commit_idempotency_key)
  WHERE commit_idempotency_key IS NOT NULL AND commit_key_reserved = true;

-- #32 import_rows
CREATE TABLE public.import_rows (
  id UUID PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES public.import_jobs(id),
  row_number INTEGER NOT NULL CHECK (row_number >= 1),
  action_kind public."ImportRowActionKind" NOT NULL,
  commit_outcome public."ImportRowCommitOutcome" NOT NULL DEFAULT 'PENDING',
  student_id UUID,
  enrolment_id UUID,
  admission_no TEXT NOT NULL,
  roll_no_in_section TEXT NOT NULL,
  section_id UUID REFERENCES public.sections(id),
  department_id UUID REFERENCES public.departments(id),
  before_snapshot_json JSONB,
  after_snapshot_json JSONB,
  issues_json JSONB,
  formula_injection_flagged BOOLEAN NOT NULL DEFAULT false,
  invited_user_id UUID REFERENCES public.users(id),
  invite_status TEXT NOT NULL DEFAULT 'NONE' CHECK (invite_status IN ('NONE', 'INVITE_CREATED', 'EMAIL_SENT', 'EMAIL_FAILED', 'SKIPPED')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_import_rows_job_row UNIQUE (job_id, row_number)
);

CREATE INDEX idx_import_rows_job_outcome ON public.import_rows (job_id, commit_outcome, row_number);

-- #34 import_commit_key_history
CREATE TABLE public.import_commit_key_history (
  commit_idempotency_key TEXT PRIMARY KEY,
  first_job_id UUID NOT NULL REFERENCES public.import_jobs(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

-- Enable & Force RLS across all 4 M3 tables
ALTER TABLE public.import_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_mappings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_jobs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_rows FORCE ROW LEVEL SECURITY;
ALTER TABLE public.import_commit_key_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_commit_key_history FORCE ROW LEVEL SECURITY;

-- Minimal M3 SQL grants for attendpro_rls_definer (zero M0/M1/M2 migration files changed)
GRANT SELECT, INSERT, UPDATE ON public.import_jobs, public.import_rows TO attendpro_rls_definer;
GRANT SELECT ON public.import_mappings TO attendpro_rls_definer;
GRANT SELECT, INSERT ON public.import_commit_key_history TO attendpro_rls_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.students, public.student_enrolments, public.student_parent_contacts TO attendpro_rls_definer;
GRANT SELECT ON public.departments, public.sections, public.department_delegates TO attendpro_rls_definer;

-- #42 app_import_caller_can_access_job(UUID)
CREATE OR REPLACE FUNCTION public.app_import_caller_can_access_job(p_job_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_job public.import_jobs%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RETURN false;
  END IF;

  IF v_role IN ('FACULTY'::public."Role", 'STUDENT'::public."Role", 'EXAM_CELL'::public."Role", 'AUDITOR'::public."Role") THEN
    RETURN false;
  END IF;

  SELECT * INTO v_job FROM public.import_jobs WHERE id = p_job_id;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_uid = '00000000-0000-0000-0000-000000000000'::uuid
    AND v_role = 'MAIN_ADMIN'::public."Role"
    AND pg_catalog.current_setting('app.worker_context', true) = 'm3-worker' THEN
    RETURN true;
  END IF;

  IF public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL) THEN
    RETURN true;
  END IF;

  IF v_job.department_id IS NOT NULL AND (
    public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", v_job.department_id)
    OR public.app_caller_has_delegate_capability(v_job.department_id, 'manage_student_profile')
  ) THEN
    RETURN true;
  END IF;

  IF v_role = 'INCHARGE'::public."Role" AND v_job.section_id IS NOT NULL THEN
    RETURN v_job.section_id = ANY(public.app_caller_section_ids());
  END IF;

  RETURN false;
END;
$$;
ALTER FUNCTION public.app_import_caller_can_access_job(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_caller_can_access_job(UUID) FROM PUBLIC;

-- #43 app_import_create_or_dedup_upload(...)
CREATE OR REPLACE FUNCTION public.app_import_create_or_dedup_upload(
  p_department_id UUID,
  p_section_id UUID,
  p_mapping_id UUID,
  p_filename TEXT,
  p_mime TEXT,
  p_sha256 TEXT,
  p_upload_fp TEXT,
  p_storage_key TEXT,
  p_correlation_id TEXT
)
RETURNS TABLE(job_id UUID, status public."ImportJobStatus", deduplicated BOOLEAN)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_dept_id UUID := p_department_id;
  v_sec public.sections%ROWTYPE;
  v_existing public.import_jobs%ROWTYPE;
  v_new_id UUID;
  v_corr TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_correlation_id), ''), pg_catalog.gen_random_uuid()::text);
  v_allowed BOOLEAN := false;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Unauthenticated upload' USING ERRCODE = '42501';
  END IF;

  IF p_section_id IS NOT NULL THEN
    SELECT * INTO v_sec FROM public.sections WHERE id = p_section_id AND archived_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target section missing or archived' USING ERRCODE = '23514';
    END IF;
    IF v_dept_id IS NOT NULL AND v_dept_id <> v_sec.department_id THEN
      RAISE EXCEPTION 'Department mismatch with target section' USING ERRCODE = '23514';
    END IF;
    v_dept_id := v_sec.department_id;
  END IF;

  IF public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL) THEN
    v_allowed := true;
  ELSIF v_dept_id IS NOT NULL AND (
    public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", v_dept_id)
    OR public.app_caller_has_delegate_capability(v_dept_id, 'manage_student_profile')
  ) THEN
    v_allowed := true;
  ELSIF v_role = 'INCHARGE'::public."Role" AND p_section_id IS NOT NULL AND p_section_id = ANY(public.app_caller_section_ids()) THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Forbidden: caller lacks upload permission for scope' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(302, pg_catalog.hashtext(p_upload_fp));

  SELECT * INTO v_existing
  FROM public.import_jobs j
  WHERE j.upload_fingerprint = p_upload_fp
    AND j.status IN (
      'UPLOADED', 'SCANNING', 'SCAN_UNAVAILABLE_RETRYABLE', 'SCAN_RETRY_EXHAUSTED',
      'VALIDATING', 'VALIDATED', 'QUEUED', 'COMMITTING',
      'PARTIAL_FAILED', 'FAILED_COMMIT_RETRYABLE'
    );

  IF FOUND THEN
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (
      v_uid, v_role, 'import_job', v_existing.id::text, v_existing.department_id,
      'import.deduplicated', pg_catalog.jsonb_build_object('uploadFingerprint', p_upload_fp), v_corr
    );
    RETURN QUERY SELECT v_existing.id, v_existing.status, true;
    RETURN;
  END IF;

  INSERT INTO public.import_jobs (
    department_id, section_id, created_by_user_id, mapping_id,
    source_filename, source_mime, source_sha256, source_storage_key,
    upload_fingerprint, status, scan_status, staging_expires_at
  ) VALUES (
    v_dept_id, p_section_id, v_uid, p_mapping_id,
    p_filename, p_mime, p_sha256, p_storage_key,
    p_upload_fp, 'UPLOADED', 'SCAN_PENDING', pg_catalog.now() + INTERVAL '7 days'
  )
  RETURNING id INTO v_new_id;

  INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
  VALUES (
    v_uid, v_role, 'import_job', v_new_id::text, v_dept_id,
    'import.uploaded', pg_catalog.jsonb_build_object('sourceSha256', p_sha256, 'filename', p_filename), v_corr
  );

  RETURN QUERY SELECT v_new_id, 'UPLOADED'::public."ImportJobStatus", false;
END;
$$;
ALTER FUNCTION public.app_import_create_or_dedup_upload(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_create_or_dedup_upload(UUID, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;

-- #44 app_import_record_scan_outcome(...)
CREATE OR REPLACE FUNCTION public.app_import_record_scan_outcome(
  p_job_id UUID,
  p_phase TEXT,
  p_outcome TEXT,
  p_error_code TEXT,
  p_correlation_id TEXT
)
RETURNS TABLE(job_id UUID, new_status public."ImportJobStatus", auto_retry_delay_sec INTEGER, purge_source_now BOOLEAN)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := NULLIF(public.app_caller_user_id(), '00000000-0000-0000-0000-000000000000'::uuid);
  v_role public."Role" := CASE WHEN v_uid IS NULL THEN NULL ELSE public.app_caller_active_role() END;
  v_job public.import_jobs%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_corr TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_correlation_id), ''), pg_catalog.gen_random_uuid()::text);
  v_next_status public."ImportJobStatus";
  v_next_scan public."ImportScanStatus";
  v_delay INTEGER := NULL;
  v_purge BOOLEAN := false;
  v_attempts INTEGER;
  v_first_ex TIMESTAMPTZ;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(p_job_id::text));

  SELECT * INTO v_job FROM public.import_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Import job not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_phase = 'BEGIN_AUTO_SCAN' THEN
    IF v_job.status NOT IN ('UPLOADED', 'SCAN_UNAVAILABLE_RETRYABLE') THEN
      RETURN QUERY SELECT v_job.id, v_job.status, NULL::INTEGER, false;
      RETURN;
    END IF;
    UPDATE public.import_jobs
    SET status = 'SCANNING',
        scan_trigger_mode = 'AUTO',
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        scan_exhausted_at = NULL,
        scan_recovery_deadline_at = NULL,
        updated_at = v_now
    WHERE id = p_job_id;
    RETURN QUERY SELECT v_job.id, 'SCANNING'::public."ImportJobStatus", NULL::INTEGER, false;
    RETURN;
  END IF;

  IF p_phase <> 'FINISH_SCAN' OR v_job.status <> 'SCANNING' THEN
    RAISE EXCEPTION 'Invalid scan transition from state %', v_job.status USING ERRCODE = '23514';
  END IF;

  IF p_outcome = 'SCAN_PASSED' THEN
    v_next_status := 'VALIDATING';
    v_next_scan := 'SCAN_PASSED';
    UPDATE public.import_jobs
    SET status = v_next_status,
        scan_status = v_next_scan,
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        scan_exhausted_at = NULL,
        scan_recovery_deadline_at = NULL,
        staging_expires_at = COALESCE(staging_expires_at, v_now + INTERVAL '7 days'),
        last_scan_error_code = NULL,
        updated_at = v_now
    WHERE id = p_job_id;
    RETURN QUERY SELECT v_job.id, v_next_status, NULL::INTEGER, false;
    RETURN;
  END IF;

  IF p_outcome IN ('REJECTED_MALWARE', 'REJECTED_UNSUPPORTED') THEN
    v_next_status := 'FAILED_PERMANENT';
    v_next_scan := 'SCAN_FAILED';
    v_purge := true;
    UPDATE public.import_jobs
    SET status = v_next_status,
        scan_status = v_next_scan,
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        scan_exhausted_at = NULL,
        scan_recovery_deadline_at = NULL,
        staging_expires_at = NULL,
        source_storage_key = NULL,
        converted_xlsx_storage_key = NULL,
        source_blob_purged_at = v_now,
        converted_xlsx_purged_at = v_now,
        failed_permanent_at = v_now,
        last_scan_error_code = p_error_code,
        last_error_code = p_error_code,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.rejected', pg_catalog.jsonb_build_object('errorCode', p_error_code), v_corr);
    RETURN QUERY SELECT v_job.id, v_next_status, NULL::INTEGER, true;
    RETURN;
  END IF;

  -- SCAN_UNAVAILABLE handling
  IF v_job.scan_trigger_mode = 'MANUAL' THEN
    IF v_job.manual_rescan_count >= 2 THEN
      v_next_status := 'FAILED_PERMANENT';
      v_next_scan := 'SCAN_FAILED';
      v_purge := true;
      UPDATE public.import_jobs
      SET status = v_next_status,
          scan_status = v_next_scan,
          auto_recovery_allowed = false,
          manual_recovery_allowed = false,
          scan_exhausted_at = NULL,
          scan_recovery_deadline_at = NULL,
          staging_expires_at = NULL,
          source_storage_key = NULL,
          converted_xlsx_storage_key = NULL,
          source_blob_purged_at = v_now,
          converted_xlsx_purged_at = v_now,
          failed_permanent_at = v_now,
          last_scan_error_code = 'SCAN_MANUAL_RETRIES_EXHAUSTED',
          last_error_code = 'SCAN_MANUAL_RETRIES_EXHAUSTED',
          updated_at = v_now
      WHERE id = p_job_id;
      INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
      VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.scan_permanently_failed', pg_catalog.jsonb_build_object('manualRescans', v_job.manual_rescan_count), v_corr);
      RETURN QUERY SELECT v_job.id, v_next_status, NULL::INTEGER, true;
      RETURN;
    END IF;

    v_first_ex := v_job.first_scan_exhausted_at;
    IF v_first_ex IS NOT NULL AND v_now >= v_first_ex + INTERVAL '24 hours' THEN
      v_next_status := 'CLEANED_UP';
      v_purge := true;
      UPDATE public.import_jobs
      SET status = v_next_status,
          scan_status = 'SCAN_UNAVAILABLE',
          auto_recovery_allowed = false,
          manual_recovery_allowed = false,
          scan_exhausted_at = NULL,
          scan_recovery_deadline_at = NULL,
          staging_expires_at = NULL,
          source_storage_key = NULL,
          converted_xlsx_storage_key = NULL,
          error_workbook_storage_key = NULL,
          source_blob_purged_at = v_now,
          converted_xlsx_purged_at = v_now,
          cleaned_up_at = v_now,
          last_scan_error_code = p_error_code,
          updated_at = v_now
      WHERE id = p_job_id;
      INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
      VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.cleaned_up', pg_catalog.jsonb_build_object('reason', 'SCAN_RECOVERY_EXPIRED_MID_SCAN'), v_corr);
      RETURN QUERY SELECT v_job.id, v_next_status, NULL::INTEGER, true;
      RETURN;
    END IF;

    UPDATE public.import_jobs
    SET status = 'SCAN_RETRY_EXHAUSTED',
        scan_status = 'SCAN_UNAVAILABLE',
        auto_recovery_allowed = false,
        manual_recovery_allowed = true,
        scan_exhausted_at = v_now,
        scan_recovery_deadline_at = v_first_ex + INTERVAL '24 hours',
        last_scan_error_code = p_error_code,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.scan_unavailable', pg_catalog.jsonb_build_object('mode', 'MANUAL', 'errorCode', p_error_code), v_corr);
    RETURN QUERY SELECT v_job.id, 'SCAN_RETRY_EXHAUSTED'::public."ImportJobStatus", NULL::INTEGER, false;
    RETURN;
  END IF;

  -- AUTO scan unavailable
  v_attempts := v_job.auto_scan_attempts + 1;
  IF v_attempts < 5 THEN
    v_delay := CASE v_attempts WHEN 1 THEN 15 WHEN 2 THEN 30 WHEN 3 THEN 60 ELSE 120 END;
    UPDATE public.import_jobs
    SET status = 'SCAN_UNAVAILABLE_RETRYABLE',
        scan_status = 'SCAN_UNAVAILABLE',
        auto_scan_attempts = v_attempts,
        auto_recovery_allowed = true,
        manual_recovery_allowed = false,
        scan_exhausted_at = NULL,
        scan_recovery_deadline_at = NULL,
        last_scan_error_code = p_error_code,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.scan_unavailable', pg_catalog.jsonb_build_object('attempt', v_attempts, 'errorCode', p_error_code), v_corr);
    RETURN QUERY SELECT v_job.id, 'SCAN_UNAVAILABLE_RETRYABLE'::public."ImportJobStatus", v_delay, false;
    RETURN;
  END IF;

  -- 5th automatic fail -> SCAN_RETRY_EXHAUSTED (immutable anchor first_scan_exhausted_at)
  v_first_ex := COALESCE(v_job.first_scan_exhausted_at, v_now);
  UPDATE public.import_jobs
  SET status = 'SCAN_RETRY_EXHAUSTED',
      scan_status = 'SCAN_UNAVAILABLE',
      auto_scan_attempts = 5,
      auto_recovery_allowed = false,
      manual_recovery_allowed = (manual_rescan_count < 2),
      first_scan_exhausted_at = v_first_ex,
      scan_exhausted_at = v_now,
      scan_recovery_deadline_at = v_first_ex + INTERVAL '24 hours',
      staging_expires_at = NULL,
      last_scan_error_code = p_error_code,
      updated_at = v_now
  WHERE id = p_job_id;
  INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
  VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.scan_unavailable', pg_catalog.jsonb_build_object('attempt', 5, 'exhausted', true, 'errorCode', p_error_code), v_corr);
  RETURN QUERY SELECT v_job.id, 'SCAN_RETRY_EXHAUSTED'::public."ImportJobStatus", NULL::INTEGER, false;
END;
$$;
ALTER FUNCTION public.app_import_record_scan_outcome(UUID, TEXT, TEXT, TEXT, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_record_scan_outcome(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;

-- #45 app_import_request_manual_rescan(UUID, TEXT)
CREATE OR REPLACE FUNCTION public.app_import_request_manual_rescan(
  p_job_id UUID,
  p_correlation_id TEXT
)
RETURNS TABLE(ok BOOLEAN, error_code TEXT, new_status public."ImportJobStatus", manual_rescan_count INTEGER)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_job public.import_jobs%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_corr TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_correlation_id), ''), pg_catalog.gen_random_uuid()::text);
  v_allowed BOOLEAN := false;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Unauthenticated rescan' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(p_job_id::text));

  SELECT * INTO v_job FROM public.import_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'JOB_NOT_FOUND'::TEXT, NULL::public."ImportJobStatus", 0;
    RETURN;
  END IF;

  IF public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL) THEN
    v_allowed := true;
  ELSIF v_role = 'HOD'::public."Role" AND v_job.department_id IS NOT NULL
    AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", v_job.department_id) THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Forbidden: manual rescan restricted to MAIN_ADMIN or department HOD' USING ERRCODE = '42501';
  END IF;

  IF v_job.status <> 'SCAN_RETRY_EXHAUSTED' THEN
    RETURN QUERY SELECT false, 'RESCAN_ONLY_ALLOWED_WHEN_EXHAUSTED'::TEXT, v_job.status, v_job.manual_rescan_count;
    RETURN;
  END IF;

  IF v_now >= v_job.scan_recovery_deadline_at THEN
    UPDATE public.import_jobs
    SET status = 'CLEANED_UP',
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        scan_exhausted_at = NULL,
        scan_recovery_deadline_at = NULL,
        source_storage_key = NULL,
        converted_xlsx_storage_key = NULL,
        source_blob_purged_at = v_now,
        cleaned_up_at = v_now,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.cleaned_up', pg_catalog.jsonb_build_object('reason', 'SCAN_RECOVERY_DEADLINE_EXPIRED'), v_corr);
    RETURN QUERY SELECT false, 'SCAN_RECOVERY_WINDOW_EXPIRED'::TEXT, 'CLEANED_UP'::public."ImportJobStatus", v_job.manual_rescan_count;
    RETURN;
  END IF;

  IF v_job.manual_rescan_count >= 2 THEN
    RETURN QUERY SELECT false, 'MANUAL_RESCAN_LIMIT_EXCEEDED'::TEXT, v_job.status, v_job.manual_rescan_count;
    RETURN;
  END IF;

  UPDATE public.import_jobs
  SET status = 'SCANNING',
      scan_status = 'SCAN_PENDING',
      scan_trigger_mode = 'MANUAL',
      manual_rescan_count = v_job.manual_rescan_count + 1,
      auto_recovery_allowed = false,
      manual_recovery_allowed = false,
      scan_exhausted_at = NULL,
      scan_recovery_deadline_at = NULL,
      updated_at = v_now
  WHERE id = p_job_id;

  INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
  VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.manual_rescan_requested', pg_catalog.jsonb_build_object('attempt', v_job.manual_rescan_count + 1), v_corr);

  RETURN QUERY SELECT true, NULL::TEXT, 'SCANNING'::public."ImportJobStatus", v_job.manual_rescan_count + 1;
END;
$$;
ALTER FUNCTION public.app_import_request_manual_rescan(UUID, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_request_manual_rescan(UUID, TEXT) FROM PUBLIC;

-- #46 app_import_finalize_validation(...)
CREATE OR REPLACE FUNCTION public.app_import_finalize_validation(
  p_job_id UUID,
  p_phase TEXT,
  p_converted_key TEXT,
  p_converted_sha256 TEXT,
  p_error_wb_key TEXT,
  p_rows_json JSONB,
  p_valid BOOLEAN,
  p_error_code TEXT,
  p_correlation_id TEXT
)
RETURNS TABLE(ok BOOLEAN, new_status public."ImportJobStatus", validated_at TIMESTAMPTZ, staging_expires_at TIMESTAMPTZ)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_job public.import_jobs%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_corr TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_correlation_id), ''), pg_catalog.gen_random_uuid()::text);
  v_create INTEGER := 0;
  v_update INTEGER := 0;
  v_noop INTEGER := 0;
  v_rej INTEGER := 0;
  v_tot INTEGER := 0;
  v_item JSONB;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(p_job_id::text));

  SELECT * INTO v_job FROM public.import_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Import job not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_phase = 'RECORD_XLS_CONVERSION' THEN
    UPDATE public.import_jobs
    SET converted_xlsx_storage_key = p_converted_key,
        converted_xlsx_sha256 = p_converted_sha256,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.xls_converted', pg_catalog.jsonb_build_object('sourceSha256', v_job.source_sha256, 'convertedXlsxSha256', p_converted_sha256), v_corr);
    RETURN QUERY SELECT true, v_job.status, v_job.validated_at, v_job.staging_expires_at;
    RETURN;
  END IF;

  IF NOT p_valid THEN
    UPDATE public.import_jobs
    SET status = 'FAILED_PERMANENT',
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        staging_expires_at = NULL,
        source_storage_key = NULL,
        converted_xlsx_storage_key = NULL,
        source_blob_purged_at = v_now,
        converted_xlsx_purged_at = CASE WHEN converted_xlsx_storage_key IS NOT NULL OR p_converted_key IS NOT NULL THEN v_now ELSE converted_xlsx_purged_at END,
        error_workbook_storage_key = p_error_wb_key,
        error_workbook_generated_at = CASE WHEN p_error_wb_key IS NOT NULL THEN v_now ELSE NULL END,
        error_workbook_expires_at = CASE WHEN p_error_wb_key IS NOT NULL THEN v_now + INTERVAL '90 days' ELSE NULL END,
        failed_permanent_at = v_now,
        last_error_code = p_error_code,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (
      v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id,
      CASE WHEN p_error_code LIKE 'CONVERTED_%' THEN 'import.converted_artifact_rejected' ELSE 'import.rejected' END,
      pg_catalog.jsonb_build_object('errorCode', p_error_code), v_corr
    );
    RETURN QUERY SELECT false, 'FAILED_PERMANENT'::public."ImportJobStatus", NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  -- Re-validate clears any prior staged rows only before entering VALIDATED (never after QUEUED)
  IF v_job.status NOT IN ('VALIDATING', 'VALIDATED') THEN
    RAISE EXCEPTION 'Cannot finalize validation in status %', v_job.status USING ERRCODE = '23514';
  END IF;

  IF p_rows_json IS NOT NULL THEN
    FOR v_item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_rows_json) LOOP
      v_tot := v_tot + 1;
      IF v_item->>'actionKind' = 'CREATE' THEN v_create := v_create + 1;
      ELSIF v_item->>'actionKind' = 'UPDATE' THEN v_update := v_update + 1;
      ELSIF v_item->>'actionKind' = 'NOOP' THEN v_noop := v_noop + 1;
      ELSE v_rej := v_rej + 1;
      END IF;

      INSERT INTO public.import_rows (
        job_id, row_number, action_kind, commit_outcome,
        student_id, enrolment_id, admission_no, roll_no_in_section,
        section_id, department_id, before_snapshot_json, after_snapshot_json,
        issues_json, formula_injection_flagged
      ) VALUES (
        p_job_id,
        (v_item->>'rowNumber')::integer,
        (v_item->>'actionKind')::public."ImportRowActionKind",
        CASE WHEN v_item->>'actionKind' = 'NOOP' THEN 'SKIPPED_NOOP'::public."ImportRowCommitOutcome"
             WHEN v_item->>'actionKind' = 'REJECTED' THEN 'FAILED_ROW'::public."ImportRowCommitOutcome"
             ELSE 'PENDING'::public."ImportRowCommitOutcome" END,
        NULLIF(v_item->>'studentId', '')::uuid,
        NULLIF(v_item->>'enrolmentId', '')::uuid,
        COALESCE(v_item->>'admissionNo', ''),
        COALESCE(v_item->>'rollNoInSection', ''),
        NULLIF(v_item->>'sectionId', '')::uuid,
        NULLIF(v_item->>'departmentId', '')::uuid,
        v_item->'beforeSnapshot',
        v_item->'afterSnapshot',
        v_item->'issues',
        COALESCE((v_item->>'formulaInjectionFlagged')::boolean, false)
      )
      ON CONFLICT (job_id, row_number) DO UPDATE
      SET action_kind = EXCLUDED.action_kind,
          commit_outcome = EXCLUDED.commit_outcome,
          student_id = EXCLUDED.student_id,
          enrolment_id = EXCLUDED.enrolment_id,
          admission_no = EXCLUDED.admission_no,
          roll_no_in_section = EXCLUDED.roll_no_in_section,
          section_id = EXCLUDED.section_id,
          department_id = EXCLUDED.department_id,
          before_snapshot_json = EXCLUDED.before_snapshot_json,
          after_snapshot_json = EXCLUDED.after_snapshot_json,
          issues_json = EXCLUDED.issues_json,
          formula_injection_flagged = EXCLUDED.formula_injection_flagged,
          updated_at = v_now;
    END LOOP;
  END IF;

  UPDATE public.import_jobs
  SET status = 'VALIDATED',
      validated_at = v_now,
      staging_expires_at = v_now + INTERVAL '7 days',
      total_rows = v_tot,
      create_count = v_create,
      update_count = v_update,
      noop_count = v_noop,
      rejected_count = v_rej,
      error_workbook_storage_key = p_error_wb_key,
      error_workbook_generated_at = CASE WHEN p_error_wb_key IS NOT NULL THEN v_now ELSE error_workbook_generated_at END,
      error_workbook_expires_at = CASE WHEN p_error_wb_key IS NOT NULL THEN v_now + INTERVAL '90 days' ELSE error_workbook_expires_at END,
      updated_at = v_now
  WHERE id = p_job_id;

  INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
  VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.validated', pg_catalog.jsonb_build_object('total', v_tot, 'create', v_create, 'update', v_update, 'noop', v_noop, 'rejected', v_rej), v_corr);

  RETURN QUERY SELECT true, 'VALIDATED'::public."ImportJobStatus", v_now, (v_now + INTERVAL '7 days');
END;
$$;
ALTER FUNCTION public.app_import_finalize_validation(UUID, TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, TEXT, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_finalize_validation(UUID, TEXT, TEXT, TEXT, TEXT, JSONB, BOOLEAN, TEXT, TEXT) FROM PUBLIC;

-- #47 app_import_claim_commit_key(UUID, TEXT, TEXT, INTEGER)
CREATE OR REPLACE FUNCTION public.app_import_claim_commit_key(
  p_job_id UUID,
  p_commit_key TEXT,
  p_correlation_id TEXT,
  p_batch_size INTEGER DEFAULT 250
)
RETURNS TABLE(outcome TEXT, job_id UUID, job_status public."ImportJobStatus", error_code TEXT)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_job public.import_jobs%ROWTYPE;
  v_owner_job_id UUID;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_corr TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_correlation_id), ''), pg_catalog.gen_random_uuid()::text);
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR NOT public.app_import_caller_can_access_job(p_job_id) THEN
    RAISE EXCEPTION 'Forbidden: cannot access import job for commit' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(303, pg_catalog.hashtext(p_commit_key));
  PERFORM pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(p_job_id::text));

  SELECT * INTO v_job FROM public.import_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'REJECTED'::TEXT, p_job_id, NULL::public."ImportJobStatus", 'JOB_NOT_FOUND'::TEXT;
    RETURN;
  END IF;

  INSERT INTO public.import_commit_key_history (commit_idempotency_key, first_job_id)
  VALUES (p_commit_key, p_job_id)
  ON CONFLICT (commit_idempotency_key) DO NOTHING;

  SELECT first_job_id INTO v_owner_job_id
  FROM public.import_commit_key_history
  WHERE commit_idempotency_key = p_commit_key;

  IF v_owner_job_id <> p_job_id THEN
    RETURN QUERY SELECT 'CONFLICT'::TEXT, v_owner_job_id, v_job.status, 'STALE_COMMIT_IDEMPOTENCY_KEY'::TEXT;
    RETURN;
  END IF;

  IF v_job.status = 'VALIDATED' THEN
    UPDATE public.import_jobs
    SET status = 'QUEUED',
        commit_idempotency_key = p_commit_key,
        commit_key_reserved = true,
        staging_expires_at = NULL,
        batch_size = COALESCE(p_batch_size, 250),
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.commit_queued', pg_catalog.jsonb_build_object('batchSize', COALESCE(p_batch_size, 250)), v_corr);
    RETURN QUERY SELECT 'QUEUED'::TEXT, v_job.id, 'QUEUED'::public."ImportJobStatus", NULL::TEXT;
    RETURN;
  END IF;

  IF v_job.commit_key_reserved AND v_job.status IN ('QUEUED', 'COMMITTING', 'COMPLETED', 'PARTIAL_FAILED', 'FAILED_COMMIT_RETRYABLE') THEN
    RETURN QUERY SELECT 'REPLAY'::TEXT, v_job.id, v_job.status, NULL::TEXT;
    RETURN;
  END IF;

  IF v_job.status = 'COMPLETED' AND NOT v_job.commit_key_reserved THEN
    RETURN QUERY SELECT 'EXPIRED'::TEXT, v_job.id, v_job.status, 'COMMIT_REPLAY_WINDOW_EXPIRED'::TEXT;
    RETURN;
  END IF;

  RETURN QUERY SELECT 'CONFLICT'::TEXT, v_job.id, v_job.status, ('COMMIT_NOT_ALLOWED_IN_STATE_' || v_job.status::text)::TEXT;
END;
$$;
ALTER FUNCTION public.app_import_claim_commit_key(UUID, TEXT, TEXT, INTEGER) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_claim_commit_key(UUID, TEXT, TEXT, INTEGER) FROM PUBLIC;

-- #48 app_import_commit_batch(UUID, TEXT, UUID[], TEXT)
CREATE OR REPLACE FUNCTION public.app_import_commit_batch(
  p_job_id UUID,
  p_phase TEXT,
  p_batch_row_ids UUID[],
  p_correlation_id TEXT
)
RETURNS TABLE(outcome TEXT, processed INTEGER, new_status public."ImportJobStatus", error_code TEXT)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := NULLIF(public.app_caller_user_id(), '00000000-0000-0000-0000-000000000000'::uuid);
  v_role public."Role" := CASE WHEN v_uid IS NULL THEN NULL ELSE public.app_caller_active_role() END;
  v_job public.import_jobs%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_corr TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_correlation_id), ''), pg_catalog.gen_random_uuid()::text);
  v_student_ids UUID[];
  v_enrolment_ids UUID[];
  v_contact_ids UUID[];
  v_sid UUID;
  v_eid UUID;
  v_cid UUID;
  v_row public.import_rows%ROWTYPE;
  v_processed INTEGER := 0;
  v_creates INTEGER := 0;
  v_updates INTEGER := 0;
  v_new_student_id UUID;
  v_new_enrolment_id UUID;
  v_after JSONB;
  v_before JSONB;
  v_upd_fields TEXT[];
  v_pending_cnt INTEGER;
  v_failed_cnt INTEGER;
  v_applied_cnt INTEGER;
  v_rec_start TIMESTAMPTZ;
  v_first_comm TIMESTAMPTZ;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(p_job_id::text));

  SELECT * INTO v_job FROM public.import_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Import job not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_phase = 'RETRY_INIT' THEN
    IF public.app_caller_user_id() IS NULL OR NOT public.app_import_caller_can_access_job(p_job_id) THEN
      RAISE EXCEPTION 'Forbidden: caller cannot retry commit for job' USING ERRCODE = '42501';
    END IF;
    IF v_job.status NOT IN ('FAILED_COMMIT_RETRYABLE', 'PARTIAL_FAILED') THEN
      RETURN QUERY SELECT 'REJECTED'::TEXT, 0, v_job.status, 'COMMIT_RETRY_INVALID_STATE'::TEXT;
      RETURN;
    END IF;
    IF v_job.commit_recovery_deadline_at IS NOT NULL AND v_now >= v_job.commit_recovery_deadline_at THEN
      RETURN QUERY SELECT 'EXPIRED'::TEXT, 0, v_job.status, 'COMMIT_RECOVERY_WINDOW_EXPIRED'::TEXT;
      RETURN;
    END IF;
    UPDATE public.import_jobs
    SET status = 'COMMITTING',
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.manual_commit_retry_requested', '{}'::jsonb, v_corr);
    RETURN QUERY SELECT 'OK'::TEXT, 0, 'COMMITTING'::public."ImportJobStatus", NULL::TEXT;
    RETURN;
  END IF;

  IF p_phase = 'BEGIN_BATCH' THEN
    IF v_job.status NOT IN ('QUEUED', 'FAILED_COMMIT_RETRYABLE', 'PARTIAL_FAILED', 'COMMITTING') THEN
      RAISE EXCEPTION 'Cannot begin commit batch in status %', v_job.status USING ERRCODE = '23514';
    END IF;
    v_first_comm := COALESCE(v_job.first_committed_at, v_now);
    UPDATE public.import_jobs
    SET status = 'COMMITTING',
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        first_committed_at = v_first_comm,
        rollback_deadline_at = COALESCE(rollback_deadline_at, v_first_comm + INTERVAL '24 hours'),
        updated_at = v_now
    WHERE id = p_job_id;
    RETURN QUERY SELECT 'OK'::TEXT, 0, 'COMMITTING'::public."ImportJobStatus", NULL::TEXT;
    RETURN;
  END IF;

  IF p_phase = 'APPLY_BATCH' THEN
    IF v_job.status <> 'COMMITTING' THEN
      RAISE EXCEPTION 'Import job must be COMMITTING for APPLY_BATCH' USING ERRCODE = '23514';
    END IF;

    -- Lock selected import_rows in row_number ASC order
    PERFORM 1 FROM public.import_rows
    WHERE job_id = p_job_id AND id = ANY(p_batch_row_ids)
    ORDER BY row_number ASC
    FOR UPDATE;

    -- Collect and lock existing students strictly via sequential sorted-UUID FOREACH loops
    SELECT pg_catalog.array_agg(sid ORDER BY sid ASC) INTO v_student_ids
    FROM (
      SELECT DISTINCT student_id AS sid
      FROM public.import_rows
      WHERE job_id = p_job_id AND id = ANY(p_batch_row_ids) AND student_id IS NOT NULL
    ) s;

    IF v_student_ids IS NOT NULL THEN
      FOREACH v_sid IN ARRAY v_student_ids LOOP
        PERFORM 1 FROM public.students WHERE id = v_sid FOR UPDATE;
      END LOOP;

      SELECT pg_catalog.array_agg(eid ORDER BY eid ASC) INTO v_enrolment_ids
      FROM (
        SELECT DISTINCT id AS eid FROM public.student_enrolments WHERE student_id = ANY(v_student_ids)
      ) e;
      IF v_enrolment_ids IS NOT NULL THEN
        FOREACH v_eid IN ARRAY v_enrolment_ids LOOP
          PERFORM 1 FROM public.student_enrolments WHERE id = v_eid FOR UPDATE;
        END LOOP;
      END IF;

      SELECT pg_catalog.array_agg(cid ORDER BY cid ASC) INTO v_contact_ids
      FROM (
        SELECT DISTINCT student_id AS cid FROM public.student_parent_contacts WHERE student_id = ANY(v_student_ids)
      ) c;
      IF v_contact_ids IS NOT NULL THEN
        FOREACH v_cid IN ARRAY v_contact_ids LOOP
          PERFORM 1 FROM public.student_parent_contacts WHERE student_id = v_cid FOR UPDATE;
        END LOOP;
      END IF;
    END IF;

    FOR v_row IN
      SELECT * FROM public.import_rows
      WHERE job_id = p_job_id AND id = ANY(p_batch_row_ids) AND commit_outcome = 'PENDING'
      ORDER BY row_number ASC
    LOOP
      v_after := v_row.after_snapshot_json;
      v_before := v_row.before_snapshot_json;

      IF v_row.action_kind = 'CREATE' THEN
        BEGIN
          INSERT INTO public.students (admission_no, full_name, email, phone, status)
          VALUES (
            pg_catalog.btrim(v_after->>'admissionNo'),
            pg_catalog.btrim(v_after->>'fullName'),
            NULLIF(v_after->>'email', ''),
            NULLIF(v_after->>'phone', ''),
            COALESCE(v_after->>'status', 'ACTIVE')
          )
          RETURNING id INTO v_new_student_id;

          DECLARE
            v_saved_role TEXT := COALESCE(pg_catalog.current_setting('app.active_role', true), '');
          BEGIN
            PERFORM pg_catalog.set_config('app.active_role', 'MAIN_ADMIN', true);
            INSERT INTO public.student_enrolments (
              student_id, student_user_id, section_id, roll_no_in_section, effective_from, created_by_id
            ) VALUES (
              v_new_student_id,
              NULL,
              (v_after->>'sectionId')::uuid,
              pg_catalog.btrim(v_after->>'rollNoInSection'),
              (v_after->>'effectiveFrom')::date,
              v_job.created_by_user_id
            )
            RETURNING id INTO v_new_enrolment_id;
            PERFORM pg_catalog.set_config('app.active_role', v_saved_role, true);
          EXCEPTION WHEN OTHERS THEN
            PERFORM pg_catalog.set_config('app.active_role', v_saved_role, true);
            RAISE;
          END;

          IF NULLIF(v_after->>'parentName', '') IS NOT NULL OR NULLIF(v_after->>'parentPhone', '') IS NOT NULL THEN
            INSERT INTO public.student_parent_contacts (student_id, parent_name, parent_phone, updated_by_id)
            VALUES (
              v_new_student_id,
              NULLIF(v_after->>'parentName', ''),
              NULLIF(v_after->>'parentPhone', ''),
              v_job.created_by_user_id
            );
          END IF;

          UPDATE public.import_rows
          SET commit_outcome = 'APPLIED_CREATE',
              student_id = v_new_student_id,
              enrolment_id = v_new_enrolment_id,
              error_message = NULL,
              updated_at = v_now
          WHERE id = v_row.id;

          v_creates := v_creates + 1;
        EXCEPTION WHEN OTHERS THEN
          UPDATE public.import_rows
          SET commit_outcome = 'FAILED_ROW',
              error_message = SQLERRM,
              updated_at = v_now
          WHERE id = v_row.id;
        END;
      ELSIF v_row.action_kind = 'UPDATE' AND v_row.student_id IS NOT NULL THEN
        BEGIN
          SELECT ARRAY(SELECT pg_catalog.jsonb_array_elements_text(v_after->'updatedFields')) INTO v_upd_fields;
          IF v_upd_fields && ARRAY['fullName', 'email', 'phone', 'status'] THEN
            UPDATE public.students
            SET full_name = CASE WHEN 'fullName' = ANY(v_upd_fields) THEN v_after->>'fullName' ELSE full_name END,
                email = CASE WHEN 'email' = ANY(v_upd_fields) THEN NULLIF(v_after->>'email', '') ELSE email END,
                phone = CASE WHEN 'phone' = ANY(v_upd_fields) THEN NULLIF(v_after->>'phone', '') ELSE phone END,
                status = CASE WHEN 'status' = ANY(v_upd_fields) THEN COALESCE(v_after->>'status', status) ELSE status END,
                updated_at = v_now
            WHERE id = v_row.student_id;
          END IF;

          IF ('rollNoInSection' = ANY(v_upd_fields)) AND v_row.enrolment_id IS NOT NULL THEN
            UPDATE public.student_enrolments
            SET roll_no_in_section = v_after->>'rollNoInSection'
            WHERE id = v_row.enrolment_id;
          END IF;

          IF v_upd_fields && ARRAY['parentName', 'parentPhone'] THEN
            INSERT INTO public.student_parent_contacts (student_id, parent_name, parent_phone, updated_by_id)
            VALUES (
              v_row.student_id,
              NULLIF(v_after->>'parentName', ''),
              NULLIF(v_after->>'parentPhone', ''),
              v_job.created_by_user_id
            )
            ON CONFLICT (student_id) DO UPDATE
            SET parent_name = CASE WHEN 'parentName' = ANY(v_upd_fields) THEN NULLIF(v_after->>'parentName', '') ELSE public.student_parent_contacts.parent_name END,
                parent_phone = CASE WHEN 'parentPhone' = ANY(v_upd_fields) THEN NULLIF(v_after->>'parentPhone', '') ELSE public.student_parent_contacts.parent_phone END,
                updated_by_id = v_job.created_by_user_id,
                updated_at = v_now;
          END IF;

          UPDATE public.import_rows
          SET commit_outcome = 'APPLIED_UPDATE',
              error_message = NULL,
              updated_at = v_now
          WHERE id = v_row.id;

          v_updates := v_updates + 1;
        EXCEPTION WHEN OTHERS THEN
          UPDATE public.import_rows
          SET commit_outcome = 'FAILED_ROW',
              error_message = SQLERRM,
              updated_at = v_now
          WHERE id = v_row.id;
        END;
      END IF;
      v_processed := v_processed + 1;
    END LOOP;

    UPDATE public.import_jobs
    SET applied_create_count = applied_create_count + v_creates,
        applied_update_count = applied_update_count + v_updates,
        updated_at = v_now
    WHERE id = p_job_id;

    RETURN QUERY SELECT 'BATCH_APPLIED'::TEXT, v_processed, 'COMMITTING'::public."ImportJobStatus", NULL::TEXT;
    RETURN;
  END IF;

  -- FINALIZE_COMMIT
  SELECT
    count(*) FILTER (WHERE action_kind IN ('CREATE', 'UPDATE') AND commit_outcome = 'PENDING')::integer,
    count(*) FILTER (WHERE action_kind IN ('CREATE', 'UPDATE') AND commit_outcome = 'FAILED_ROW')::integer,
    count(*) FILTER (WHERE commit_outcome IN ('APPLIED_CREATE', 'APPLIED_UPDATE'))::integer
  INTO v_pending_cnt, v_failed_cnt, v_applied_cnt
  FROM public.import_rows
  WHERE job_id = p_job_id;

  IF p_phase = 'FAIL_TRANSIENT' THEN
    v_rec_start := COALESCE(v_job.commit_recovery_started_at, v_now);
    UPDATE public.import_jobs
    SET status = CASE WHEN v_applied_cnt > 0 THEN 'PARTIAL_FAILED'::public."ImportJobStatus" ELSE 'FAILED_COMMIT_RETRYABLE'::public."ImportJobStatus" END,
        auto_recovery_allowed = true,
        manual_recovery_allowed = true,
        commit_recovery_started_at = v_rec_start,
        commit_recovery_deadline_at = v_rec_start + INTERVAL '7 days',
        source_blob_expires_at = CASE WHEN v_applied_cnt > 0 THEN COALESCE(source_blob_expires_at, COALESCE(v_job.first_committed_at, v_now) + INTERVAL '90 days') ELSE source_blob_expires_at END,
        error_workbook_expires_at = CASE WHEN v_applied_cnt > 0 AND error_workbook_storage_key IS NOT NULL THEN COALESCE(error_workbook_expires_at, COALESCE(error_workbook_generated_at, v_now) + INTERVAL '90 days') ELSE error_workbook_expires_at END,
        last_error_code = 'TRANSIENT_COMMIT_ERROR',
        updated_at = v_now
    WHERE id = p_job_id;
    RETURN QUERY SELECT
      CASE WHEN v_applied_cnt > 0 THEN 'PARTIAL_FAILED'::TEXT ELSE 'RETRYABLE'::TEXT END,
      v_applied_cnt,
      CASE WHEN v_applied_cnt > 0 THEN 'PARTIAL_FAILED'::public."ImportJobStatus" ELSE 'FAILED_COMMIT_RETRYABLE'::public."ImportJobStatus" END,
      'TRANSIENT_COMMIT_ERROR'::TEXT;
    RETURN;
  END IF;

  IF v_pending_cnt = 0 AND v_failed_cnt = 0 THEN
    UPDATE public.import_jobs
    SET status = 'COMPLETED',
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        completed_at = v_now,
        commit_key_expires_at = v_now + INTERVAL '7 days',
        source_blob_expires_at = v_now + INTERVAL '90 days',
        error_workbook_expires_at = CASE WHEN error_workbook_storage_key IS NOT NULL THEN COALESCE(error_workbook_generated_at, v_now) + INTERVAL '90 days' ELSE NULL END,
        converted_xlsx_storage_key = NULL,
        converted_xlsx_purged_at = COALESCE(converted_xlsx_purged_at, CASE WHEN converted_xlsx_storage_key IS NOT NULL THEN v_now ELSE NULL END),
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.committed', pg_catalog.jsonb_build_object('applied', v_applied_cnt), v_corr);
    RETURN QUERY SELECT 'COMPLETED'::TEXT, v_applied_cnt, 'COMPLETED'::public."ImportJobStatus", NULL::TEXT;
    RETURN;
  END IF;

  -- Partial commit (some applied + some pending/failed) OR zero-applied + failed rows
  IF v_applied_cnt > 0 THEN
    v_rec_start := COALESCE(v_job.commit_recovery_started_at, v_now);
    UPDATE public.import_jobs
    SET status = 'PARTIAL_FAILED',
        auto_recovery_allowed = true,
        manual_recovery_allowed = true,
        commit_recovery_started_at = v_rec_start,
        commit_recovery_deadline_at = v_rec_start + INTERVAL '7 days',
        source_blob_expires_at = COALESCE(v_job.first_committed_at, v_now) + INTERVAL '90 days',
        error_workbook_expires_at = COALESCE(v_job.error_workbook_generated_at, v_now) + INTERVAL '90 days',
        converted_xlsx_storage_key = NULL,
        converted_xlsx_purged_at = COALESCE(converted_xlsx_purged_at, CASE WHEN converted_xlsx_storage_key IS NOT NULL THEN v_now ELSE NULL END),
        updated_at = v_now
    WHERE id = p_job_id;
    RETURN QUERY SELECT 'PARTIAL_FAILED'::TEXT, v_applied_cnt, 'PARTIAL_FAILED'::public."ImportJobStatus", 'PARTIAL_COMMIT_ERRORS'::TEXT;
    RETURN;
  END IF;

  v_rec_start := COALESCE(v_job.commit_recovery_started_at, v_now);
  UPDATE public.import_jobs
  SET status = 'FAILED_COMMIT_RETRYABLE',
      auto_recovery_allowed = true,
      manual_recovery_allowed = true,
      commit_recovery_started_at = v_rec_start,
      commit_recovery_deadline_at = v_rec_start + INTERVAL '7 days',
      converted_xlsx_storage_key = NULL,
      converted_xlsx_purged_at = COALESCE(converted_xlsx_purged_at, CASE WHEN converted_xlsx_storage_key IS NOT NULL THEN v_now ELSE NULL END),
      updated_at = v_now
  WHERE id = p_job_id;
  RETURN QUERY SELECT 'RETRYABLE'::TEXT, 0, 'FAILED_COMMIT_RETRYABLE'::public."ImportJobStatus", 'ROW_COMMIT_ERRORS'::TEXT;
END;
$$;
ALTER FUNCTION public.app_import_commit_batch(UUID, TEXT, UUID[], TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_commit_batch(UUID, TEXT, UUID[], TEXT) FROM PUBLIC;

-- #49 app_import_mark_invites_provisioned(UUID, TEXT, JSONB, TEXT)
CREATE OR REPLACE FUNCTION public.app_import_mark_invites_provisioned(
  p_job_id UUID,
  p_phase TEXT,
  p_links_json JSONB,
  p_correlation_id TEXT
)
RETURNS TABLE(ok BOOLEAN, error_code TEXT, processed_count INTEGER)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_job public.import_jobs%ROWTYPE;
  v_student_ids UUID[];
  v_sid UUID;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_corr TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_correlation_id), ''), pg_catalog.gen_random_uuid()::text);
  v_item JSONB;
  v_cnt INTEGER := 0;
  v_row public.import_rows%ROWTYPE;
  v_cur_user_id UUID;
BEGIN
  IF v_uid IS NULL OR NOT public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL) THEN
    RAISE EXCEPTION 'Forbidden: invitations restricted to MAIN_ADMIN' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(p_job_id::text));

  SELECT * INTO v_job FROM public.import_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'JOB_NOT_FOUND'::TEXT, 0;
    RETURN;
  END IF;

  IF p_phase = 'LINK_PRE_EMAIL' THEN
    IF v_job.status IN ('ROLLED_BACK', 'PARTIAL_FINALIZED', 'CLEANED_UP') OR v_job.rolled_back_at IS NOT NULL THEN
      RETURN QUERY SELECT false, ('JOB_ALREADY_' || v_job.status::text)::TEXT, 0;
      RETURN;
    END IF;
    IF v_job.status NOT IN ('COMPLETED', 'PARTIAL_FAILED') THEN
      RETURN QUERY SELECT false, 'JOB_NOT_INVITE_ELIGIBLE'::TEXT, 0;
      RETURN;
    END IF;

    PERFORM 1 FROM public.import_rows WHERE job_id = p_job_id ORDER BY row_number ASC FOR UPDATE;

    SELECT pg_catalog.array_agg(sid ORDER BY sid ASC) INTO v_student_ids
    FROM (
      SELECT DISTINCT student_id AS sid
      FROM public.import_rows
      WHERE job_id = p_job_id AND student_id IS NOT NULL AND commit_outcome IN ('APPLIED_CREATE', 'APPLIED_UPDATE')
    ) s;
    IF v_student_ids IS NOT NULL THEN
      FOREACH v_sid IN ARRAY v_student_ids LOOP
        PERFORM 1 FROM public.students WHERE id = v_sid FOR UPDATE;
      END LOOP;
    END IF;

    FOR v_item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_links_json) LOOP
      SELECT * INTO v_row FROM public.import_rows WHERE id = (v_item->>'rowId')::uuid AND job_id = p_job_id;
      IF FOUND AND v_row.student_id IS NOT NULL AND v_row.invited_user_id IS NULL THEN
        SELECT user_id INTO v_cur_user_id FROM public.students WHERE id = v_row.student_id;
        IF v_cur_user_id IS NULL THEN
          UPDATE public.students SET user_id = (v_item->>'userId')::uuid, updated_at = v_now WHERE id = v_row.student_id;
          UPDATE public.import_rows SET invited_user_id = (v_item->>'userId')::uuid, invite_status = 'INVITE_CREATED', updated_at = v_now WHERE id = v_row.id;
          v_cnt := v_cnt + 1;
        ELSE
          UPDATE public.import_rows SET invite_status = 'SKIPPED', updated_at = v_now WHERE id = v_row.id;
        END IF;
      END IF;
    END LOOP;

    RETURN QUERY SELECT true, NULL::TEXT, v_cnt;
    RETURN;
  END IF;

  -- RECORD_EMAIL_DELIVERY
  FOR v_item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_links_json) LOOP
    UPDATE public.import_rows
    SET invite_status = (v_item->>'status'),
        error_message = NULLIF(v_item->>'error', ''),
        updated_at = v_now
    WHERE id = (v_item->>'rowId')::uuid AND job_id = p_job_id;
    v_cnt := v_cnt + 1;
  END LOOP;

  RETURN QUERY SELECT true, NULL::TEXT, v_cnt;
END;
$$;
ALTER FUNCTION public.app_import_mark_invites_provisioned(UUID, TEXT, JSONB, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_mark_invites_provisioned(UUID, TEXT, JSONB, TEXT) FROM PUBLIC;

-- #50 app_import_rollback_job(UUID, TEXT, TEXT)
CREATE OR REPLACE FUNCTION public.app_import_rollback_job(
  p_job_id UUID,
  p_reason TEXT,
  p_correlation_id TEXT
)
RETURNS TABLE(
  outcome TEXT,
  conflict_fingerprint TEXT,
  conflicts_json JSONB,
  scope_department_id UUID,
  deleted_students INTEGER,
  restored_students INTEGER
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_job public.import_jobs%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_corr TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_correlation_id), ''), pg_catalog.gen_random_uuid()::text);
  v_allowed BOOLEAN := false;
  v_conflicts JSONB := '[]'::jsonb;
  v_student_ids UUID[];
  v_enrolment_ids UUID[];
  v_contact_ids UUID[];
  v_sid UUID;
  v_eid UUID;
  v_cid UUID;
  v_row public.import_rows%ROWTYPE;
  v_st public.students%ROWTYPE;
  v_enr_cnt INTEGER;
  v_att_exists BOOLEAN := false;
  v_has_invites BOOLEAN := false;
  v_del_cnt INTEGER := 0;
  v_res_cnt INTEGER := 0;
  v_total_rb INTEGER := 0;
  v_before JSONB;
  v_after JSONB;
  v_fp TEXT;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Unauthenticated rollback' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(p_job_id::text));

  SELECT * INTO v_job FROM public.import_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    v_conflicts := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'JOB_NOT_FOUND'));
    RETURN QUERY SELECT 'CONFLICT'::TEXT, pg_catalog.md5(v_conflicts::text), v_conflicts, NULL::UUID, 0, 0;
    RETURN;
  END IF;

  IF public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL) THEN
    v_allowed := true;
  ELSIF v_role = 'HOD'::public."Role" AND v_job.department_id IS NOT NULL
    AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", v_job.department_id) THEN
    v_allowed := true;
  ELSIF v_role = 'INCHARGE'::public."Role" AND v_job.section_id IS NOT NULL
    AND v_job.created_by_user_id = v_uid
    AND v_job.section_id = ANY(public.app_caller_section_ids()) THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Forbidden: caller lacks rollback authority for import scope' USING ERRCODE = '42501';
  END IF;

  IF v_job.status IN ('PARTIAL_FINALIZED', 'ROLLED_BACK', 'CLEANED_UP') THEN
    v_conflicts := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'JOB_' || v_job.status::text));
    RETURN QUERY SELECT 'CONFLICT'::TEXT, pg_catalog.md5(p_job_id::text || v_conflicts::text), v_conflicts, v_job.department_id, 0, 0;
    RETURN;
  END IF;

  IF v_job.status NOT IN ('COMPLETED', 'PARTIAL_FAILED') THEN
    v_conflicts := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'ROLLBACK_INVALID_STATE', 'status', v_job.status));
    RETURN QUERY SELECT 'CONFLICT'::TEXT, pg_catalog.md5(p_job_id::text || v_conflicts::text), v_conflicts, v_job.department_id, 0, 0;
    RETURN;
  END IF;

  IF v_job.rollback_deadline_at IS NULL OR v_now >= v_job.rollback_deadline_at THEN
    v_conflicts := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'ROLLBACK_WINDOW_EXPIRED'));
    RETURN QUERY SELECT 'CONFLICT'::TEXT, pg_catalog.md5(p_job_id::text || 'ROLLBACK_WINDOW_EXPIRED'), v_conflicts, v_job.department_id, 0, 0;
    RETURN;
  END IF;

  -- Lock import_rows in deterministic order
  PERFORM 1 FROM public.import_rows WHERE job_id = p_job_id ORDER BY row_number ASC FOR UPDATE;

  SELECT EXISTS(
    SELECT 1 FROM public.import_rows WHERE job_id = p_job_id AND invited_user_id IS NOT NULL
  ) INTO v_has_invites;
  IF v_has_invites THEN
    v_conflicts := v_conflicts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'INVITES_ALREADY_PROVISIONED'));
  END IF;

  -- Lock affected students, enrolments, and parent contacts strictly via sorted FOREACH loops
  SELECT pg_catalog.array_agg(sid ORDER BY sid ASC) INTO v_student_ids
  FROM (
    SELECT DISTINCT student_id AS sid
    FROM public.import_rows
    WHERE job_id = p_job_id AND commit_outcome IN ('APPLIED_CREATE', 'APPLIED_UPDATE') AND student_id IS NOT NULL
  ) s;

  IF v_student_ids IS NOT NULL THEN
    FOREACH v_sid IN ARRAY v_student_ids LOOP
      PERFORM 1 FROM public.students WHERE id = v_sid FOR UPDATE;
    END LOOP;

    SELECT pg_catalog.array_agg(eid ORDER BY eid ASC) INTO v_enrolment_ids
    FROM (
      SELECT DISTINCT id AS eid FROM public.student_enrolments WHERE student_id = ANY(v_student_ids)
    ) e;
    IF v_enrolment_ids IS NOT NULL THEN
      FOREACH v_eid IN ARRAY v_enrolment_ids LOOP
        PERFORM 1 FROM public.student_enrolments WHERE id = v_eid FOR UPDATE;
      END LOOP;
    END IF;

    SELECT pg_catalog.array_agg(cid ORDER BY cid ASC) INTO v_contact_ids
    FROM (
      SELECT DISTINCT student_id AS cid FROM public.student_parent_contacts WHERE student_id = ANY(v_student_ids)
    ) c;
    IF v_contact_ids IS NOT NULL THEN
      FOREACH v_cid IN ARRAY v_contact_ids LOOP
        PERFORM 1 FROM public.student_parent_contacts WHERE student_id = v_cid FOR UPDATE;
      END LOOP;
    END IF;

    -- M3-DEC-10 strict linked-account protection across BOTH APPLIED_CREATE and APPLIED_UPDATE
    FOR v_row IN
      SELECT * FROM public.import_rows
      WHERE job_id = p_job_id AND commit_outcome IN ('APPLIED_CREATE', 'APPLIED_UPDATE')
      ORDER BY row_number ASC
    LOOP
      SELECT * INTO v_st FROM public.students WHERE id = v_row.student_id;
      IF NOT FOUND THEN
        v_conflicts := v_conflicts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'STUDENT_MISSING', 'rowNumber', v_row.row_number));
        CONTINUE;
      END IF;
      IF v_st.user_id IS NOT NULL THEN
        v_conflicts := v_conflicts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'STUDENT_ACCOUNT_LINKED', 'studentId', v_st.id, 'rowNumber', v_row.row_number));
      END IF;
      v_after := v_row.after_snapshot_json;
      IF v_after IS NOT NULL AND (
        v_st.full_name IS DISTINCT FROM pg_catalog.btrim(v_after->>'fullName')
        OR v_st.email IS DISTINCT FROM NULLIF(v_after->>'email', '')
        OR v_st.phone IS DISTINCT FROM NULLIF(v_after->>'phone', '')
        OR v_st.status IS DISTINCT FROM COALESCE(v_after->>'status', 'ACTIVE')
      ) THEN
        v_conflicts := v_conflicts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'POST_IMPORT_STUDENT_MODIFIED', 'studentId', v_st.id, 'rowNumber', v_row.row_number));
      END IF;
      IF v_row.commit_outcome = 'APPLIED_CREATE' THEN
        SELECT count(*)::integer INTO v_enr_cnt FROM public.student_enrolments WHERE student_id = v_st.id;
        IF v_enr_cnt > 1 THEN
          v_conflicts := v_conflicts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'POST_IMPORT_TRANSFER_EXISTS', 'studentId', v_st.id, 'rowNumber', v_row.row_number));
        END IF;
      END IF;
      -- Guard against concurrent M2 attendance records once M5 creates attendance_records
      IF pg_catalog.to_regclass('public.attendance_records') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.attendance_records WHERE student_id = $1)' INTO v_att_exists USING v_st.id;
        IF v_att_exists THEN
          v_conflicts := v_conflicts || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('code', 'ATTENDANCE_RECORDS_EXIST', 'studentId', v_st.id, 'rowNumber', v_row.row_number));
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF pg_catalog.jsonb_array_length(v_conflicts) > 0 THEN
    v_fp := pg_catalog.md5(p_job_id::text || ':' || v_conflicts::text);
    -- ZERO WRITES in TX-A on conflict
    RETURN QUERY SELECT 'CONFLICT'::TEXT, v_fp, v_conflicts, v_job.department_id, 0, 0;
    RETURN;
  END IF;

  -- Clean rollback inside TX-A (preserve historical applied_* counts; track rolled_back_row_count separately)
  FOR v_row IN
    SELECT * FROM public.import_rows
    WHERE job_id = p_job_id AND commit_outcome IN ('APPLIED_CREATE', 'APPLIED_UPDATE')
    ORDER BY row_number ASC
  LOOP
    IF v_row.commit_outcome = 'APPLIED_CREATE' AND v_row.student_id IS NOT NULL THEN
      DELETE FROM public.student_parent_contacts WHERE student_id = v_row.student_id;
      DELETE FROM public.student_enrolments WHERE student_id = v_row.student_id;
      DELETE FROM public.students WHERE id = v_row.student_id;
      v_del_cnt := v_del_cnt + 1;
    ELSIF v_row.commit_outcome = 'APPLIED_UPDATE' AND v_row.student_id IS NOT NULL AND v_row.before_snapshot_json IS NOT NULL THEN
      v_before := v_row.before_snapshot_json;
      v_after := v_row.after_snapshot_json;
      UPDATE public.students
      SET full_name = v_before->>'fullName',
          email = NULLIF(v_before->>'email', ''),
          phone = NULLIF(v_before->>'phone', ''),
          status = COALESCE(v_before->>'status', 'ACTIVE'),
          updated_at = v_now
      WHERE id = v_row.student_id;

      IF v_row.enrolment_id IS NOT NULL AND NULLIF(v_before->>'rollNoInSection', '') IS NOT NULL THEN
        UPDATE public.student_enrolments
        SET roll_no_in_section = v_before->>'rollNoInSection'
        WHERE id = v_row.enrolment_id;
      END IF;

      IF NULLIF(v_before->>'parentName', '') IS NULL AND NULLIF(v_before->>'parentPhone', '') IS NULL THEN
        DELETE FROM public.student_parent_contacts WHERE student_id = v_row.student_id;
      ELSE
        INSERT INTO public.student_parent_contacts (student_id, parent_name, parent_phone, updated_by_id)
        VALUES (
          v_row.student_id,
          NULLIF(v_before->>'parentName', ''),
          NULLIF(v_before->>'parentPhone', ''),
          v_uid
        )
        ON CONFLICT (student_id) DO UPDATE
        SET parent_name = NULLIF(v_before->>'parentName', ''),
            parent_phone = NULLIF(v_before->>'parentPhone', ''),
            updated_by_id = v_uid,
            updated_at = v_now;
      END IF;

      v_res_cnt := v_res_cnt + 1;
    END IF;

    UPDATE public.import_rows
    SET commit_outcome = 'ROLLED_BACK',
        updated_at = v_now
    WHERE id = v_row.id;
    v_total_rb := v_total_rb + 1;
  END LOOP;

  UPDATE public.import_jobs
  SET status = 'ROLLED_BACK',
      auto_recovery_allowed = false,
      manual_recovery_allowed = false,
      commit_key_reserved = false,
      commit_key_released_at = v_now,
      rolled_back_at = v_now,
      rolled_back_by_user_id = v_uid,
      rollback_reason = p_reason,
      rolled_back_row_count = v_total_rb,
      converted_xlsx_storage_key = NULL,
      converted_xlsx_purged_at = COALESCE(converted_xlsx_purged_at, CASE WHEN converted_xlsx_storage_key IS NOT NULL THEN v_now ELSE NULL END),
      source_blob_expires_at = v_now + INTERVAL '90 days',
      error_workbook_expires_at = CASE WHEN error_workbook_storage_key IS NOT NULL THEN COALESCE(error_workbook_generated_at, v_now) + INTERVAL '90 days' ELSE NULL END,
      updated_at = v_now
  WHERE id = p_job_id;

  INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, reason, new_json, correlation_id)
  VALUES (
    v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id,
    'import.rolled_back', p_reason,
    pg_catalog.jsonb_build_object('deletedStudents', v_del_cnt, 'restoredStudents', v_res_cnt, 'rolledBackRows', v_total_rb),
    v_corr
  );

  RETURN QUERY SELECT 'ROLLED_BACK'::TEXT, NULL::TEXT, NULL::JSONB, v_job.department_id, v_del_cnt, v_res_cnt;
END;
$$;
ALTER FUNCTION public.app_import_rollback_job(UUID, TEXT, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_rollback_job(UUID, TEXT, TEXT) FROM PUBLIC;

-- #51 app_import_janitor_step(UUID, TEXT, JSONB, TEXT)
CREATE OR REPLACE FUNCTION public.app_import_janitor_step(
  p_job_id UUID,
  p_action TEXT,
  p_purge_results JSONB,
  p_correlation_id TEXT
)
RETURNS TABLE(outcome TEXT, new_status public."ImportJobStatus", action_taken TEXT)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := NULLIF(public.app_caller_user_id(), '00000000-0000-0000-0000-000000000000'::uuid);
  v_role public."Role" := CASE WHEN v_uid IS NULL THEN NULL ELSE public.app_caller_active_role() END;
  v_job public.import_jobs%ROWTYPE;
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_corr TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_correlation_id), ''), pg_catalog.gen_random_uuid()::text);
  v_uncommitted INTEGER := 0;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(301, pg_catalog.hashtext(p_job_id::text));

  SELECT * INTO v_job FROM public.import_jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'MISSING'::TEXT, NULL::public."ImportJobStatus", 'NONE'::TEXT;
    RETURN;
  END IF;

  -- Unconditionally skip active in-flight executions under lock (301)
  IF v_job.status IN ('SCANNING', 'QUEUED', 'COMMITTING') THEN
    RETURN QUERY SELECT 'SKIPPED_ACTIVE'::TEXT, v_job.status, 'SKIPPED'::TEXT;
    RETURN;
  END IF;

  IF p_action = 'PURGE_FAILED' THEN
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.artifact_purge_failed', COALESCE(p_purge_results, '{}'::jsonb), v_corr);
    RETURN QUERY SELECT 'PURGE_FAILED'::TEXT, v_job.status, 'PURGE_FAILED'::TEXT;
    RETURN;
  END IF;

  IF p_action = 'CLEAN_EXPIRED' THEN
    UPDATE public.import_jobs
    SET status = 'CLEANED_UP',
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        commit_key_reserved = false,
        commit_key_released_at = COALESCE(commit_key_released_at, CASE WHEN commit_key_reserved THEN v_now ELSE NULL END),
        scan_exhausted_at = NULL,
        scan_recovery_deadline_at = NULL,
        staging_expires_at = NULL,
        source_storage_key = NULL,
        converted_xlsx_storage_key = NULL,
        error_workbook_storage_key = NULL,
        source_blob_purged_at = COALESCE(source_blob_purged_at, v_now),
        converted_xlsx_purged_at = COALESCE(converted_xlsx_purged_at, v_now),
        error_workbook_purged_at = COALESCE(error_workbook_purged_at, v_now),
        cleaned_up_at = v_now,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.cleaned_up', COALESCE(p_purge_results, '{}'::jsonb), v_corr);
    RETURN QUERY SELECT 'CLEANED_UP'::TEXT, 'CLEANED_UP'::public."ImportJobStatus", 'CLEANED_UP'::TEXT;
    RETURN;
  END IF;

  IF p_action = 'FINALIZE_PARTIAL' AND v_job.status = 'PARTIAL_FAILED' THEN
    PERFORM 1 FROM public.import_rows WHERE job_id = p_job_id ORDER BY row_number ASC FOR UPDATE;
    UPDATE public.import_rows
    SET commit_outcome = 'EXPIRED_UNCOMMITTED',
        updated_at = v_now
    WHERE job_id = p_job_id AND commit_outcome IN ('PENDING', 'FAILED_ROW');
    GET DIAGNOSTICS v_uncommitted = ROW_COUNT;

    UPDATE public.import_jobs
    SET status = 'PARTIAL_FINALIZED',
        auto_recovery_allowed = false,
        manual_recovery_allowed = false,
        commit_key_reserved = false,
        commit_key_released_at = v_now,
        partial_finalized_at = v_now,
        converted_xlsx_storage_key = NULL,
        converted_xlsx_purged_at = COALESCE(converted_xlsx_purged_at, CASE WHEN converted_xlsx_storage_key IS NOT NULL THEN v_now ELSE NULL END),
        error_workbook_expires_at = v_now + INTERVAL '90 days',
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (
      v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id,
      'import.partial_finalized',
      pg_catalog.jsonb_build_object('committedCreate', v_job.applied_create_count, 'committedUpdate', v_job.applied_update_count, 'expiredUncommitted', v_uncommitted),
      v_corr
    );
    RETURN QUERY SELECT 'PARTIAL_FINALIZED'::TEXT, 'PARTIAL_FINALIZED'::public."ImportJobStatus", 'FINALIZE_PARTIAL'::TEXT;
    RETURN;
  END IF;

  IF p_action = 'RELEASE_COMMIT_KEY' AND v_job.status = 'COMPLETED' AND v_job.commit_key_reserved THEN
    UPDATE public.import_jobs
    SET commit_key_reserved = false,
        commit_key_released_at = v_now,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.commit_key_released', '{}'::jsonb, v_corr);
    RETURN QUERY SELECT 'RELEASED_COMMIT_KEY'::TEXT, v_job.status, 'RELEASE_COMMIT_KEY'::TEXT;
    RETURN;
  END IF;

  IF p_action = 'PURGE_ARTIFACTS' THEN
    UPDATE public.import_jobs
    SET source_storage_key = CASE WHEN COALESCE((p_purge_results->>'purgeSource')::boolean, false) THEN NULL ELSE source_storage_key END,
        source_blob_purged_at = CASE WHEN COALESCE((p_purge_results->>'purgeSource')::boolean, false) THEN v_now ELSE source_blob_purged_at END,
        error_workbook_storage_key = CASE WHEN COALESCE((p_purge_results->>'purgeErrorWb')::boolean, false) THEN NULL ELSE error_workbook_storage_key END,
        error_workbook_purged_at = CASE WHEN COALESCE((p_purge_results->>'purgeErrorWb')::boolean, false) THEN v_now ELSE error_workbook_purged_at END,
        updated_at = v_now
    WHERE id = p_job_id;
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id)
    VALUES (v_uid, v_role, 'import_job', v_job.id::text, v_job.department_id, 'import.artifacts_purged', COALESCE(p_purge_results, '{}'::jsonb), v_corr);
    RETURN QUERY SELECT 'PURGED_ARTIFACTS'::TEXT, v_job.status, 'PURGE_ARTIFACTS'::TEXT;
    RETURN;
  END IF;

  RETURN QUERY SELECT 'NOOP'::TEXT, v_job.status, 'NOOP'::TEXT;
END;
$$;
ALTER FUNCTION public.app_import_janitor_step(UUID, TEXT, JSONB, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_import_janitor_step(UUID, TEXT, JSONB, TEXT) FROM PUBLIC;

-- RLS Policies for all 4 M3 tables
CREATE POLICY import_jobs_select_policy ON public.import_jobs
  FOR SELECT TO attendpro_app
  USING (public.app_import_caller_can_access_job(id));

CREATE POLICY import_rows_select_policy ON public.import_rows
  FOR SELECT TO attendpro_app
  USING (public.app_import_caller_can_access_job(job_id));

CREATE POLICY import_commit_key_history_select_policy ON public.import_commit_key_history
  FOR SELECT TO attendpro_app
  USING (public.app_import_caller_can_access_job(first_job_id));

CREATE POLICY import_mappings_select_policy ON public.import_mappings
  FOR SELECT TO attendpro_app
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (department_id IS NOT NULL AND (
      public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
      OR public.app_caller_has_delegate_capability(department_id, 'manage_student_profile')
    ))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND (
        (section_id IS NOT NULL AND section_id = ANY(public.app_caller_section_ids()))
        OR (section_id IS NULL AND department_id IS NOT NULL AND department_id = ANY(public.app_caller_department_ids()))
      )
    )
  );

CREATE POLICY import_mappings_write_policy ON public.import_mappings
  FOR ALL TO attendpro_app
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (department_id IS NOT NULL AND (
      public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
      OR public.app_caller_has_delegate_capability(department_id, 'manage_student_profile')
    ))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND section_id IS NOT NULL AND section_id = ANY(public.app_caller_section_ids())
    )
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (department_id IS NOT NULL AND (
      public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
      OR public.app_caller_has_delegate_capability(department_id, 'manage_student_profile')
    ))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND section_id IS NOT NULL AND section_id = ANY(public.app_caller_section_ids())
    )
  );

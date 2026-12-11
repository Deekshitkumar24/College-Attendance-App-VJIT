# M3 Schema, Security, Lock Protocol & Routine Design (`PLAN-M3 APPROVED`)

> **Status:** **`PLAN-M3 APPROVED`** (Planning approval & closure recorded **11 December 2026**; implementation branch `m3-import` and M3 migrations have **not** been created).  
> **Scope:** Authoritative M3 additive database, RLS, scanner/commit clock, advisory-lock, and `SECURITY DEFINER` specification preserving M0 (`1` table), M1 (`11` tables, `15` `SECURITY DEFINER` + `1` `SECURITY INVOKER`), and M2 (`18` tables, `26` `SECURITY DEFINER` `#16`–`#41`) **100% unmodified**. Cumulative post-M3 totals: **`34` application tables** in `public` (`35` physical tables incl. `_prisma_migrations`), **`51` `SECURITY DEFINER` routines + `1` M1 `SECURITY INVOKER` trigger = `52` functions**.

---

## 1. M3 Additive Tables (`#31`–`#34`), Grants & `ENABLE`/`FORCE RLS` (`[Proposed design]`)

All 4 M3 tables enable and force PostgreSQL Row-Level Security (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`) with zero `DELETE`/`TRUNCATE`/`TRIGGER`/`REFERENCES` privileges granted to `attendpro_app`:

| # | Table | `attendpro_app` Grants (`NOBYPASSRLS`) | `attendpro_rls_definer` Grants (`BYPASSRLS`) | Policy Scope & Notes |
|---|---|---|---|---|
| **31** | `public.import_jobs` | `SELECT` ONLY *(all state/clock/hash writes flow strictly through `#43`–`#51`)* | `SELECT, INSERT, UPDATE` (`0` `DELETE`) | `SELECT` invokes `#42 app_import_caller_can_access_job(id)` (`MAIN_ADMIN` full, `HOD`/delegate own dept, `INCHARGE` own section). |
| **32** | `public.import_rows` | `SELECT` ONLY *(staging & outcomes mutated strictly via `#46`, `#48`–`#51`)* | `SELECT, INSERT, UPDATE` (`0` `DELETE`) | `SELECT` delegates via `#42 app_import_caller_can_access_job(job_id)`. |
| **33** | `public.import_mappings` | `SELECT, INSERT, UPDATE (template_name, mapping_version, column_map_json, archived_at, updated_by_user_id, updated_at)` | `SELECT` | Saved header-mapping templates (`MAIN_ADMIN` global/dept, `HOD`/delegate dept, `INCHARGE` read dept shared + write own section). |
| **34** | `public.import_commit_key_history` | `SELECT` ONLY *(claims inserted strictly via `#47`)* | `SELECT, INSERT` (`0` `UPDATE`/`DELETE`) | Permanent `PRIMARY KEY (commit_idempotency_key)` ledger bound to `first_job_id`; `SELECT` scoped via `#42`. |

**Narrow M3 Grants to `attendpro_rls_definer` on Existing M2 Entity Tables (`0` Changes to `attendpro_app` or M0/M1/M2 Policies):**
* `attendpro_rls_definer` receives explicit minimal `SELECT, INSERT, UPDATE` on `students`, `student_enrolments`, `student_parent_contacts` (plus narrow `DELETE` strictly inside `#50 app_import_rollback_job` for `APPLIED_CREATE` M3-created rows verified free of links/attendance/transfers), `SELECT` on `departments`, `sections`, `department_delegates`, `attendance_records`, and `users`.

---

## 2. `import_jobs` Schema, Clocks, Constraints & Partial Indexes (`[Proposed design]`)

* **15-State `import_job_status` Enum:** `UPLOADED`, `SCANNING`, `SCAN_UNAVAILABLE_RETRYABLE`, `SCAN_RETRY_EXHAUSTED`, `VALIDATING`, `VALIDATED`, `QUEUED`, `COMMITTING`, `COMPLETED`, `PARTIAL_FAILED`, `PARTIAL_FINALIZED`, `FAILED_COMMIT_RETRYABLE`, `FAILED_PERMANENT`, `ROLLED_BACK`, `CLEANED_UP`.
* **Columns Added for Determinism & Reconciled Clocks:**
  * `validated_at TIMESTAMPTZ` (populated at `VALIDATING -> VALIDATED`; sets `staging_expires_at = validated_at + INTERVAL '7 days'`).
  * `first_scan_exhausted_at TIMESTAMPTZ` *(immutable once first set)*, `scan_exhausted_at TIMESTAMPTZ` *(`NULL` outside `SCAN_RETRY_EXHAUSTED`)*, `scan_recovery_deadline_at TIMESTAMPTZ` *(`first_scan_exhausted_at + 24h` when `SCAN_RETRY_EXHAUSTED`; `NULL` otherwise)*.
  * `commit_recovery_started_at TIMESTAMPTZ` *(set strictly once via `COALESCE(commit_recovery_started_at, pg_catalog.now())` on 1st entry into `FAILED_COMMIT_RETRYABLE` or `PARTIAL_FAILED`; preserved immutable across retries/state switches between them)* and `commit_recovery_deadline_at TIMESTAMPTZ` (`commit_recovery_started_at + 7 days`).
  * `converted_xlsx_storage_key TEXT`, `converted_xlsx_sha256 CHAR(64)`, `converted_xlsx_purged_at TIMESTAMPTZ`.
  * `commit_key_reserved BOOLEAN NOT NULL DEFAULT false`, `commit_key_expires_at TIMESTAMPTZ`, `commit_key_released_at TIMESTAMPTZ`.
  * `auto_recovery_allowed BOOLEAN NOT NULL DEFAULT false`, `manual_recovery_allowed BOOLEAN NOT NULL DEFAULT false`, `auto_scan_attempts INT NOT NULL DEFAULT 0 CHECK (auto_scan_attempts BETWEEN 0 AND 5)`, `manual_rescan_count INT NOT NULL DEFAULT 0 CHECK (manual_rescan_count BETWEEN 0 AND 2)`.
  * `first_committed_at TIMESTAMPTZ`, `rollback_deadline_at TIMESTAMPTZ` (`+24h`), `completed_at TIMESTAMPTZ`, `failed_permanent_at TIMESTAMPTZ`, `partial_finalized_at TIMESTAMPTZ`, `cleaned_up_at TIMESTAMPTZ`, `rolled_back_at TIMESTAMPTZ`, `source_blob_expires_at TIMESTAMPTZ` / `error_workbook_expires_at TIMESTAMPTZ` (`+90d` per `D-15`), `source_blob_purged_at TIMESTAMPTZ`, `error_workbook_purged_at TIMESTAMPTZ`.
* **Enforced DB Check Constraints & Indexes:**
  1. `chk_import_jobs_recovery_flags`: `auto_recovery_allowed = (status IN ('SCAN_UNAVAILABLE_RETRYABLE', 'FAILED_COMMIT_RETRYABLE', 'PARTIAL_FAILED'))` AND `manual_recovery_allowed = (status IN ('FAILED_COMMIT_RETRYABLE', 'PARTIAL_FAILED') OR (status = 'SCAN_RETRY_EXHAUSTED' AND manual_rescan_count < 2))`.
  2. `chk_import_jobs_scan_deadline_scope`: `(status = 'SCAN_RETRY_EXHAUSTED') = (scan_exhausted_at IS NOT NULL AND scan_recovery_deadline_at IS NOT NULL)` AND `(status <> 'SCAN_RETRY_EXHAUSTED' OR (first_scan_exhausted_at IS NOT NULL AND scan_recovery_deadline_at = first_scan_exhausted_at + INTERVAL '24 hours' AND manual_rescan_count < 2))`.
  3. `chk_import_jobs_staging_clock`: `(status IN ('UPLOADED', 'SCAN_UNAVAILABLE_RETRYABLE', 'VALIDATING', 'VALIDATED')) -> (staging_expires_at IS NOT NULL)` AND `(status = 'VALIDATED') -> (validated_at IS NOT NULL AND staging_expires_at = validated_at + INTERVAL '7 days')`.
  4. `chk_import_jobs_commit_recovery_clock`: `(status IN ('FAILED_COMMIT_RETRYABLE', 'PARTIAL_FAILED')) -> (commit_recovery_started_at IS NOT NULL AND commit_recovery_deadline_at = commit_recovery_started_at + INTERVAL '7 days')` AND `(commit_recovery_started_at IS NULL) = (commit_recovery_deadline_at IS NULL)` AND `(commit_recovery_started_at IS NULL OR commit_recovery_deadline_at = commit_recovery_started_at + INTERVAL '7 days')`.
  5. `chk_import_jobs_commit_key_reservation`: `commit_key_reserved = true` allowed only with non-null `commit_idempotency_key` in `QUEUED`, `COMMITTING`, `COMPLETED`, `PARTIAL_FAILED`, `FAILED_COMMIT_RETRYABLE`; required `true` in `QUEUED`, `COMMITTING`, `PARTIAL_FAILED`, `FAILED_COMMIT_RETRYABLE`; required `false` outside those 5 states.
  6. `uq_import_jobs_active_upload_fp`: `UNIQUE (upload_fingerprint) WHERE status IN ('UPLOADED', 'SCANNING', 'SCAN_UNAVAILABLE_RETRYABLE', 'SCAN_RETRY_EXHAUSTED', 'VALIDATING', 'VALIDATED', 'QUEUED', 'COMMITTING', 'PARTIAL_FAILED', 'FAILED_COMMIT_RETRYABLE')`.
  7. `uq_import_jobs_active_commit_key`: `UNIQUE (commit_idempotency_key) WHERE commit_idempotency_key IS NOT NULL AND commit_key_reserved = true`.

---

## 3. Authoritative Inventory of All Ten M3 `SECURITY DEFINER` Routines (`#42`–`#51`)

All 10 routines are owned by `attendpro_rls_definer`, set `SET search_path = pg_catalog, public, pg_temp`, revoke `EXECUTE` from `PUBLIC`, and grant `EXECUTE` strictly to `attendpro_app`:

| # | Proposed Routine Signature | Volatility | Primary Locks & Transaction Role |
|---|---|---|---|
| **42** | `public.app_import_caller_can_access_job(p_job_id UUID) RETURNS BOOLEAN` | `STABLE` | RLS helper (`#31`, `#32`, `#34`) reusing M1 `#1`–`#4` & M2 `#16`–`#20` |
| **43** | `public.app_import_create_or_dedup_upload(p_department_id UUID, p_section_id UUID, p_mapping_id UUID, p_filename TEXT, p_mime TEXT, p_sha256 TEXT, p_upload_fp TEXT, p_storage_key TEXT, p_correlation_id TEXT) RETURNS TABLE(job_id UUID, status public.import_job_status, deduplicated BOOLEAN)` | `VOLATILE` | `(302, hashtext(p_upload_fp))` upload dedup / creation (`UPLOADED`) |
| **44** | `public.app_import_record_scan_outcome(p_job_id UUID, p_phase TEXT, p_outcome TEXT, p_error_code TEXT, p_correlation_id TEXT) RETURNS TABLE(job_id UUID, new_status public.import_job_status, auto_retry_delay_sec INTEGER, purge_source_now BOOLEAN)` | `VOLATILE` | `(301, hashtext(p_job_id))` -> `import_jobs FOR UPDATE`; scan transitions #1–#4, #6a–#9 |
| **45** | `public.app_import_request_manual_rescan(p_job_id UUID, p_correlation_id TEXT) RETURNS TABLE(ok BOOLEAN, error_code TEXT, new_status public.import_job_status, manual_rescan_count INTEGER)` | `VOLATILE` | `(301, hashtext(p_job_id))` -> `import_jobs FOR UPDATE`; `SCAN_RETRY_EXHAUSTED` only, `<24h` check, `<2` cap, clears exhaustion clocks |
| **46** | `public.app_import_finalize_validation(p_job_id UUID, p_phase TEXT, p_converted_key TEXT, p_converted_sha256 TEXT, p_error_wb_key TEXT, p_rows_json JSONB, p_valid BOOLEAN, p_error_code TEXT, p_correlation_id TEXT) RETURNS TABLE(ok BOOLEAN, new_status public.import_job_status, validated_at TIMESTAMPTZ, staging_expires_at TIMESTAMPTZ)` | `VOLATILE` | `(301, hashtext(p_job_id))` -> `import_jobs FOR UPDATE`; persists `converted_xlsx_sha256`, `validated_at`, `staging_expires_at`, `import_rows` |
| **47** | `public.app_import_claim_commit_key(p_job_id UUID, p_commit_key TEXT, p_correlation_id TEXT) RETURNS TABLE(outcome TEXT, job_id UUID, job_status public.import_job_status, error_code TEXT)` | `VOLATILE` | `(303, hashtext(p_commit_key))` -> `(301, hashtext(p_job_id))` -> `import_jobs FOR UPDATE` -> `import_commit_key_history` PK |
| **48** | `public.app_import_commit_batch(p_job_id UUID, p_phase TEXT, p_batch_row_ids UUID[], p_correlation_id TEXT) RETURNS TABLE(outcome TEXT, processed INTEGER, new_status public.import_job_status, error_code TEXT)` | `VOLATILE` | `(301)` -> `import_jobs` -> `import_rows` -> sequential `FOREACH` UUID loop: `students(id ASC)` -> `student_enrolments(id ASC)` -> `student_parent_contacts(id ASC)` |
| **49** | `public.app_import_mark_invites_provisioned(p_job_id UUID, p_phase TEXT, p_links_json JSONB, p_correlation_id TEXT) RETURNS TABLE(ok BOOLEAN, error_code TEXT, processed_count INTEGER)` | `VOLATILE` | `(301)` -> `import_jobs` -> `import_rows` -> sequential `FOREACH` `students(id ASC)` inside `tx_invite` (`MAIN_ADMIN` only) + post-commit email delivery update |
| **50** | `public.app_import_rollback_job(p_job_id UUID, p_reason TEXT, p_correlation_id TEXT) RETURNS TABLE(outcome TEXT, conflict_fingerprint TEXT, conflicts_json JSONB, scope_department_id UUID, deleted_students INTEGER, restored_students INTEGER)` | `VOLATILE` | `TX-A`: `(301)` -> `import_jobs` -> `import_rows` -> sequential `FOREACH` `students` -> `student_enrolments` -> `student_parent_contacts`; `M3-DEC-10` strict `user_id` check; `0` writes on conflict (caller sentinel -> `TX-B` `(305)`) |
| **51** | `public.app_import_janitor_step(p_job_id UUID, p_action TEXT, p_purge_results JSONB, p_correlation_id TEXT) RETURNS TABLE(outcome TEXT, new_status public.import_job_status, action_taken TEXT)` | `VOLATILE` | `(301)` -> `import_jobs FOR UPDATE` (skips `SCANNING`, `QUEUED`, `COMMITTING`); handles `CLEANED_UP`, `PARTIAL_FINALIZED` (`EXPIRED_UNCOMMITTED`), 7d `commit_key_reserved` release, `90d` `*_purged_at`, `ENOENT` idempotency |

---

## 4. Global Lock Order & Cross-Milestone Inspection Obligations

* **Exact Global Lock Order (`two-int4` `pg_advisory_xact_lock`, M2 `202`/`203` untouched):**
  `(303, commit_key)` *(`#47` only)* → `(301, job_id)` *(`#44`–`#51`)* → `import_jobs` → `import_commit_key_history` → `import_rows` → sequential `FOREACH` `students (id ASC)` → `student_enrolments (id ASC)` → `student_parent_contacts (id ASC)`. Disjoint `(302)` (`#43`) and `(305)` (`TX-B`) never overlap Levels 0–4.
* **Mandatory M2/M3 Verification Prerequisite (`[Not independently verified]`):** Before claiming complete M2/M3 cross-milestone deadlock freedom, inspect M2 triggers (`#28`–`#41` in [migration.sql](file:///e:/collegeattendance/antigravity-attendance/packages/db/prisma/migrations/20261211000000_m2_structure_transfers_rls/migration.sql#L1352-L1496)), `StudentsService` lines `1–249`, `DepartmentsService`, and `AcademicsService`, and run concurrent M2/M3 PG16 integration stress tests (`AT-M3-18`).

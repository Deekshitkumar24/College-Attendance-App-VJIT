-- M2: Institution Structure, Delegates, Contiguous Status Versioning & Normalized Student Transfers
-- Zero modifications to M0 (system_metadata) or M1 (11 tables, 15 SECURITY DEFINER routines, 1 SECURITY INVOKER trigger, grants, RLS policies).

-- 0. PostgreSQL 16 core contrib extension isolated in dedicated schema (verified v1.7, trusted = true)
CREATE SCHEMA IF NOT EXISTS "extensions";
REVOKE ALL ON SCHEMA "extensions" FROM PUBLIC;
GRANT USAGE ON SCHEMA "extensions" TO PUBLIC;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA "extensions";

-- ============================================================================
-- 1. Create the 18 M2 Application Tables (30 app tables total in public; 31 physical incl. _prisma_migrations)
-- ============================================================================

-- 1.1 institution_profiles (singleton, logo_storage_key locked NULL pending Q-15, timezone locked NULL pending Q-09)
CREATE TABLE "institution_profiles" (
  "singleton_key"     BOOLEAN NOT NULL DEFAULT true,
  "institution_name"  TEXT NOT NULL,
  "short_name"        TEXT,
  "letterhead_header" TEXT,
  "letterhead_footer" TEXT,
  "logo_storage_key"  TEXT,
  "timezone"          TEXT,
  "working_days"      TEXT[] NOT NULL DEFAULT ARRAY['MON','TUE','WED','THU','FRI','SAT']::TEXT[],
  "periods_per_day"   SMALLINT NOT NULL DEFAULT 8,
  "updated_by_id"     UUID NOT NULL,
  "created_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "institution_profiles_pkey" PRIMARY KEY ("singleton_key"),
  CONSTRAINT "institution_profiles_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_institution_singleton" CHECK ("singleton_key" = true),
  CONSTRAINT "chk_institution_name_nonblank" CHECK (pg_catalog.btrim("institution_name") <> ''),
  CONSTRAINT "chk_institution_periods_range" CHECK ("periods_per_day" BETWEEN 1 AND 12),
  CONSTRAINT "chk_institution_logo_deferred_null" CHECK ("logo_storage_key" IS NULL),
  CONSTRAINT "chk_institution_working_days_valid" CHECK (
    pg_catalog.cardinality("working_days") >= 1
    AND "working_days" <@ ARRAY['MON','TUE','WED','THU','FRI','SAT','SUN']::TEXT[]
  )
);

-- 1.2 attendance_status_definitions
CREATE TABLE "attendance_status_definitions" (
  "id"               UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "code"             TEXT NOT NULL,
  "version_no"       INTEGER NOT NULL,
  "label"            TEXT NOT NULL,
  "counts_as"        TEXT NOT NULL,
  "weight"           NUMERIC(3,2),
  "is_system_locked" BOOLEAN NOT NULL DEFAULT false,
  "effective_from"   DATE NOT NULL,
  "effective_to"     DATE,
  "created_by_id"    UUID NOT NULL,
  "created_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "attendance_status_definitions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "attendance_status_definitions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_status_code_enum" CHECK ("code" IN ('PRESENT','LATE','LEFT_EARLY','OD','EXCUSED','ABSENT','NOT_RECORDED')),
  CONSTRAINT "chk_status_version_positive" CHECK ("version_no" >= 1),
  CONSTRAINT "chk_status_label_nonblank" CHECK (pg_catalog.btrim("label") <> ''),
  CONSTRAINT "chk_status_counts_as_enum" CHECK ("counts_as" IN ('ATTENDED','ABSENT','EXCLUDED','BLOCKING')),
  CONSTRAINT "chk_status_weight_rule" CHECK (
    ("counts_as" = 'ATTENDED' AND "weight" IS NOT NULL AND "weight" >= 0.00 AND "weight" <= 1.00)
    OR ("counts_as" <> 'ATTENDED' AND "weight" IS NULL)
  ),
  CONSTRAINT "chk_status_not_recorded_locked" CHECK (
    "code" <> 'NOT_RECORDED'
    OR ("counts_as" = 'BLOCKING' AND "weight" IS NULL AND "is_system_locked" = true)
  ),
  CONSTRAINT "chk_status_interval_valid" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  CONSTRAINT "uq_status_code_version" UNIQUE ("code", "version_no"),
  CONSTRAINT "excl_status_code_no_overlap" EXCLUDE USING gist (
    "code" "extensions".gist_text_ops WITH =,
    pg_catalog.daterange("effective_from", "effective_to", '[)') WITH &&
  )
);

CREATE UNIQUE INDEX "uq_status_code_single_open_tail"
  ON "attendance_status_definitions"("code")
  WHERE ("effective_to" IS NULL);

CREATE INDEX "idx_status_code_dates"
  ON "attendance_status_definitions"("code", "effective_from", "effective_to");

-- 1.3 departments
CREATE TABLE "departments" (
  "id"            UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "code"          TEXT NOT NULL,
  "name"          TEXT NOT NULL,
  "archived_at"   TIMESTAMPTZ(6),
  "created_by_id" UUID NOT NULL,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "departments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "departments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_departments_nonblank" CHECK (pg_catalog.btrim("code") <> '' AND pg_catalog.btrim("name") <> '')
);

CREATE UNIQUE INDEX "uq_departments_code_ci"
  ON "departments" (pg_catalog.lower(pg_catalog.btrim("code")));

CREATE INDEX "idx_departments_archived"
  ON "departments"("archived_at");

-- 1.4 department_hod_pointers
CREATE TABLE "department_hod_pointers" (
  "department_id"      UUID NOT NULL,
  "status"             TEXT NOT NULL,
  "user_id"            UUID,
  "role_assignment_id" UUID,
  "assigned_at"        TIMESTAMPTZ(6),
  "valid_from"         DATE,
  "valid_to"           DATE,
  "updated_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "department_hod_pointers_pkey" PRIMARY KEY ("department_id"),
  CONSTRAINT "department_hod_pointers_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "department_hod_pointers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "department_hod_pointers_role_assignment_id_fkey" FOREIGN KEY ("role_assignment_id") REFERENCES "role_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_hod_pointer_status" CHECK ("status" IN ('ACTIVE', 'VACANT')),
  CONSTRAINT "chk_hod_pointer_state" CHECK (
    (
      "status" = 'ACTIVE'
      AND "user_id" IS NOT NULL
      AND "role_assignment_id" IS NOT NULL
      AND "assigned_at" IS NOT NULL
      AND "valid_from" IS NOT NULL
      AND ("valid_to" IS NULL OR "valid_to" >= "valid_from")
    )
    OR (
      "status" = 'VACANT'
      AND "user_id" IS NULL
      AND "role_assignment_id" IS NULL
      AND "assigned_at" IS NULL
      AND "valid_from" IS NULL
      AND "valid_to" IS NULL
    )
  )
);

CREATE INDEX "idx_hod_pointer_user"
  ON "department_hod_pointers"("user_id")
  WHERE ("user_id" IS NOT NULL);

-- 1.5 department_hod_histories (strictly append-only)
CREATE TABLE "department_hod_histories" (
  "id"                 UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "department_id"      UUID NOT NULL,
  "user_id"            UUID NOT NULL,
  "role_assignment_id" UUID NOT NULL,
  "event_type"         TEXT NOT NULL,
  "effective_from"     DATE NOT NULL,
  "effective_to"       DATE,
  "reason"             TEXT NOT NULL,
  "actor_id"           UUID NOT NULL,
  "occurred_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "department_hod_histories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "department_hod_histories_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "department_hod_histories_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "department_hod_histories_role_assignment_id_fkey" FOREIGN KEY ("role_assignment_id") REFERENCES "role_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "department_hod_histories_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_hod_history_event_type" CHECK ("event_type" IN ('ASSIGNED', 'REPLACED', 'REVOKED', 'EXPIRED')),
  CONSTRAINT "chk_hod_history_reason_nonblank" CHECK (pg_catalog.btrim("reason") <> ''),
  CONSTRAINT "chk_hod_history_dates" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from")
);

CREATE INDEX "idx_hod_history_dept_time"
  ON "department_hod_histories"("department_id", "occurred_at" DESC);

-- 1.6 department_delegates (overlay model M2-DEC-01)
CREATE TABLE "department_delegates" (
  "id"                     UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "department_id"          UUID NOT NULL,
  "user_id"                UUID NOT NULL,
  "granted_by_hod_user_id" UUID NOT NULL,
  "capabilities"           TEXT[] NOT NULL,
  "valid_from"             DATE NOT NULL,
  "valid_to"               DATE NOT NULL,
  "reason"                 TEXT NOT NULL,
  "revoked_at"             TIMESTAMPTZ(6),
  "revoked_by_id"          UUID,
  "revoke_reason"          TEXT,
  "expiry_logged_at"       TIMESTAMPTZ(6),
  "created_at"             TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "department_delegates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "department_delegates_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "department_delegates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "department_delegates_granted_by_hod_user_id_fkey" FOREIGN KEY ("granted_by_hod_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "department_delegates_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_delegate_dates" CHECK ("valid_to" >= "valid_from" AND "valid_to" <= ("valid_from" + 179)),
  CONSTRAINT "chk_delegate_caps_nonempty" CHECK (pg_catalog.cardinality("capabilities") > 0),
  CONSTRAINT "chk_delegate_allowed_caps" CHECK (
    "capabilities" <@ ARRAY[
      'manage_programmes',
      'manage_sections',
      'manage_section_incharges',
      'manage_subjects_and_offerings',
      'manage_allocations',
      'manage_holidays',
      'manage_student_profile',
      'transfer_student',
      'view_structure'
    ]::TEXT[]
  ),
  CONSTRAINT "chk_delegate_no_self_grant" CHECK ("user_id" <> "granted_by_hod_user_id"),
  CONSTRAINT "chk_delegate_reason_nonblank" CHECK (pg_catalog.btrim("reason") <> ''),
  CONSTRAINT "chk_delegate_revoke_consistent" CHECK (
    ("revoked_at" IS NULL AND "revoked_by_id" IS NULL AND "revoke_reason" IS NULL)
    OR ("revoked_at" IS NOT NULL AND "revoked_by_id" IS NOT NULL AND pg_catalog.btrim("revoke_reason") <> '')
  ),
  CONSTRAINT "excl_delegate_active_overlap" EXCLUDE USING gist (
    "department_id" "extensions".gist_uuid_ops WITH =,
    "user_id" "extensions".gist_uuid_ops WITH =,
    pg_catalog.daterange("valid_from", ("valid_to" + 1), '[)') WITH &&
  ) WHERE ("revoked_at" IS NULL)
);

CREATE INDEX "idx_delegates_user_dept"
  ON "department_delegates"("user_id", "department_id", "valid_from", "valid_to")
  WHERE ("revoked_at" IS NULL);

-- 1.7 programmes
CREATE TABLE "programmes" (
  "id"                 UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "department_id"      UUID NOT NULL,
  "code"               TEXT NOT NULL,
  "name"               TEXT NOT NULL,
  "duration_semesters" SMALLINT NOT NULL DEFAULT 8,
  "archived_at"        TIMESTAMPTZ(6),
  "created_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "programmes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "programmes_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "uq_programmes_id_dept" UNIQUE ("id", "department_id"),
  CONSTRAINT "chk_programmes_valid" CHECK (pg_catalog.btrim("code") <> '' AND pg_catalog.btrim("name") <> '' AND "duration_semesters" BETWEEN 1 AND 16)
);

CREATE UNIQUE INDEX "uq_programmes_dept_code_ci"
  ON "programmes"("department_id", pg_catalog.lower(pg_catalog.btrim("code")));

-- 1.8 academic_years
CREATE TABLE "academic_years" (
  "id"          UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "code"        TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "start_date"  DATE NOT NULL,
  "end_date"    DATE NOT NULL,
  "archived_at" TIMESTAMPTZ(6),
  "created_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"  TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "academic_years_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chk_academic_years_valid" CHECK (pg_catalog.btrim("code") <> '' AND pg_catalog.btrim("name") <> '' AND "end_date" > "start_date")
);

CREATE UNIQUE INDEX "uq_academic_years_code_ci"
  ON "academic_years"(pg_catalog.lower(pg_catalog.btrim("code")));

-- 1.9 semesters
CREATE TABLE "semesters" (
  "id"               UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "academic_year_id" UUID NOT NULL,
  "code"             TEXT NOT NULL,
  "name"             TEXT NOT NULL,
  "semester_number"  SMALLINT NOT NULL,
  "start_date"       DATE NOT NULL,
  "end_date"         DATE NOT NULL,
  "archived_at"      TIMESTAMPTZ(6),
  "created_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "semesters_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "semesters_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "uq_semesters_id_year" UNIQUE ("id", "academic_year_id"),
  CONSTRAINT "chk_semesters_valid" CHECK (
    pg_catalog.btrim("code") <> ''
    AND pg_catalog.btrim("name") <> ''
    AND "semester_number" BETWEEN 1 AND 16
    AND "end_date" > "start_date"
  )
);

CREATE UNIQUE INDEX "uq_semesters_year_code_ci"
  ON "semesters"("academic_year_id", pg_catalog.lower(pg_catalog.btrim("code")));

-- 1.10 sections
CREATE TABLE "sections" (
  "id"                  UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "department_id"       UUID NOT NULL,
  "programme_id"        UUID NOT NULL,
  "academic_year_id"    UUID NOT NULL,
  "semester_id"         UUID NOT NULL,
  "code"                TEXT NOT NULL,
  "name"                TEXT NOT NULL,
  "primary_incharge_id" UUID,
  "co_incharge_id"      UUID,
  "archived_at"         TIMESTAMPTZ(6),
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "sections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sections_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sections_programme_id_department_id_fkey" FOREIGN KEY ("programme_id", "department_id") REFERENCES "programmes"("id", "department_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sections_semester_id_academic_year_id_fkey" FOREIGN KEY ("semester_id", "academic_year_id") REFERENCES "semesters"("id", "academic_year_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sections_primary_incharge_id_fkey" FOREIGN KEY ("primary_incharge_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "sections_co_incharge_id_fkey" FOREIGN KEY ("co_incharge_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_sections_nonblank" CHECK (pg_catalog.btrim("code") <> '' AND pg_catalog.btrim("name") <> ''),
  CONSTRAINT "chk_sections_distinct_incharges" CHECK ("primary_incharge_id" IS NULL OR "co_incharge_id" IS NULL OR "primary_incharge_id" <> "co_incharge_id")
);

CREATE UNIQUE INDEX "uq_sections_sem_code_ci"
  ON "sections"("semester_id", pg_catalog.lower(pg_catalog.btrim("code")));

CREATE INDEX "idx_sections_dept_sem"
  ON "sections"("department_id", "semester_id");

-- 1.11 section_subgroup_configs
CREATE TABLE "section_subgroup_configs" (
  "section_id"         UUID NOT NULL,
  "mode"               TEXT NOT NULL,
  "batch_a_start"      TEXT,
  "batch_a_end"        TEXT,
  "batch_b_start"      TEXT,
  "batch_b_end"        TEXT,
  "import_column_name" TEXT,
  "batch_a_value"      TEXT,
  "batch_b_value"      TEXT,
  "updated_by_id"      UUID NOT NULL,
  "created_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "section_subgroup_configs_pkey" PRIMARY KEY ("section_id"),
  CONSTRAINT "section_subgroup_configs_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "section_subgroup_configs_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_subgroup_mode" CHECK ("mode" IN ('ROLL_RANGE', 'IMPORT_COLUMN')),
  CONSTRAINT "chk_subgroup_fields" CHECK (
    (
      "mode" = 'ROLL_RANGE'
      AND "batch_a_start" IS NOT NULL
      AND "batch_a_end" IS NOT NULL
      AND "batch_b_start" IS NOT NULL
      AND "batch_b_end" IS NOT NULL
      AND "import_column_name" IS NULL
      AND "batch_a_value" IS NULL
      AND "batch_b_value" IS NULL
    )
    OR (
      "mode" = 'IMPORT_COLUMN'
      AND "import_column_name" IS NOT NULL
      AND "batch_a_value" IS NOT NULL
      AND "batch_b_value" IS NOT NULL
      AND "batch_a_value" <> "batch_b_value"
      AND "batch_a_start" IS NULL
      AND "batch_a_end" IS NULL
      AND "batch_b_start" IS NULL
      AND "batch_b_end" IS NULL
    )
  )
);

-- 1.12 subjects
CREATE TABLE "subjects" (
  "id"            UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "department_id" UUID NOT NULL,
  "programme_id"  UUID,
  "code"          TEXT NOT NULL,
  "name"          TEXT NOT NULL,
  "subject_type"  TEXT NOT NULL DEFAULT 'THEORY',
  "archived_at"   TIMESTAMPTZ(6),
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "subjects_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "subjects_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "subjects_programme_id_fkey" FOREIGN KEY ("programme_id") REFERENCES "programmes"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_subjects_valid" CHECK (
    pg_catalog.btrim("code") <> ''
    AND pg_catalog.btrim("name") <> ''
    AND "subject_type" IN ('THEORY', 'LAB', 'ELECTIVE', 'OTHER')
  )
);

CREATE UNIQUE INDEX "uq_subjects_dept_code_ci"
  ON "subjects"("department_id", pg_catalog.lower(pg_catalog.btrim("code")));

-- 1.13 subject_offerings
CREATE TABLE "subject_offerings" (
  "id"            UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "section_id"    UUID NOT NULL,
  "subject_id"    UUID NOT NULL,
  "subgroup_code" TEXT NOT NULL DEFAULT 'ALL',
  "archived_at"   TIMESTAMPTZ(6),
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "subject_offerings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "subject_offerings_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "subject_offerings_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_offering_subgroup" CHECK ("subgroup_code" IN ('ALL', 'BATCH_A', 'BATCH_B'))
);

CREATE UNIQUE INDEX "uq_offering_section_subject_subgroup"
  ON "subject_offerings"("section_id", "subject_id", "subgroup_code")
  WHERE ("archived_at" IS NULL);

-- 1.14 faculty_allocations
CREATE TABLE "faculty_allocations" (
  "id"                  UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "subject_offering_id" UUID NOT NULL,
  "faculty_user_id"     UUID NOT NULL,
  "is_primary"          BOOLEAN NOT NULL DEFAULT true,
  "valid_from"          DATE NOT NULL,
  "valid_to"            DATE NOT NULL,
  "revoked_at"          TIMESTAMPTZ(6),
  "revoked_by_id"       UUID,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "faculty_allocations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "faculty_allocations_subject_offering_id_fkey" FOREIGN KEY ("subject_offering_id") REFERENCES "subject_offerings"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "faculty_allocations_faculty_user_id_fkey" FOREIGN KEY ("faculty_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "faculty_allocations_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_faculty_alloc_dates" CHECK ("valid_to" >= "valid_from"),
  CONSTRAINT "excl_faculty_alloc_primary_overlap" EXCLUDE USING gist (
    "subject_offering_id" "extensions".gist_uuid_ops WITH =,
    pg_catalog.daterange("valid_from", ("valid_to" + 1), '[)') WITH &&
  ) WHERE ("is_primary" = true AND "revoked_at" IS NULL)
);

CREATE INDEX "idx_alloc_faculty_dates"
  ON "faculty_allocations"("faculty_user_id", "valid_from", "valid_to")
  WHERE ("revoked_at" IS NULL);

-- 1.15 holidays
CREATE TABLE "holidays" (
  "id"            UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "scope_type"    TEXT NOT NULL,
  "department_id" UUID,
  "title"         TEXT NOT NULL,
  "reason"        TEXT NOT NULL,
  "start_date"    DATE NOT NULL,
  "end_date"      DATE NOT NULL,
  "archived_at"   TIMESTAMPTZ(6),
  "created_by_id" UUID NOT NULL,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "holidays_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "holidays_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "holidays_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_holidays_dates" CHECK ("end_date" >= "start_date"),
  CONSTRAINT "chk_holidays_nonblank" CHECK (pg_catalog.btrim("title") <> '' AND pg_catalog.btrim("reason") <> ''),
  CONSTRAINT "chk_holidays_scope" CHECK (
    ("scope_type" = 'INSTITUTION' AND "department_id" IS NULL)
    OR ("scope_type" = 'DEPARTMENT' AND "department_id" IS NOT NULL)
  )
);

CREATE INDEX "idx_holidays_scope_dates"
  ON "holidays"("scope_type", "department_id", "start_date", "end_date")
  WHERE ("archived_at" IS NULL);

-- 1.16 students (zero department_id, zero dept_id, zero roll_no, zero parent columns)
CREATE TABLE "students" (
  "id"           UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "user_id"      UUID,
  "admission_no" TEXT NOT NULL,
  "full_name"    TEXT NOT NULL,
  "email"        TEXT,
  "phone"        TEXT,
  "status"       TEXT NOT NULL DEFAULT 'ACTIVE',
  "created_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"   TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "students_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "uq_students_user_id" UNIQUE ("user_id"),
  CONSTRAINT "uq_students_id_user_id" UNIQUE ("id", "user_id"),
  CONSTRAINT "students_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_students_nonblank" CHECK (pg_catalog.btrim("admission_no") <> '' AND pg_catalog.btrim("full_name") <> ''),
  CONSTRAINT "chk_students_status" CHECK ("status" IN ('ACTIVE', 'INACTIVE', 'GRADUATED', 'WITHDRAWN'))
);

CREATE UNIQUE INDEX "uq_students_admission_no_ci"
  ON "students"(pg_catalog.lower(pg_catalog.btrim("admission_no")));

-- 1.17 student_enrolments
CREATE TABLE "student_enrolments" (
  "id"                       UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "student_id"               UUID NOT NULL,
  "student_user_id"          UUID,
  "section_id"               UUID NOT NULL,
  "roll_no_in_section"       TEXT NOT NULL,
  "effective_from"           DATE NOT NULL,
  "effective_to"             DATE,
  "transfer_reason"          TEXT,
  "transfer_idempotency_key" TEXT,
  "created_by_id"            UUID NOT NULL,
  "created_at"               TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "student_enrolments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "student_enrolments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "student_enrolments_student_user_id_fkey" FOREIGN KEY ("student_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "fk_enrolments_student_user" FOREIGN KEY ("student_id", "student_user_id") REFERENCES "students"("id", "user_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "student_enrolments_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "student_enrolments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "chk_enrolment_interval_valid" CHECK ("effective_to" IS NULL OR "effective_to" > "effective_from"),
  CONSTRAINT "chk_enrolment_roll_nonblank" CHECK (pg_catalog.btrim("roll_no_in_section") <> ''),
  CONSTRAINT "excl_enrolment_student_no_overlap" EXCLUDE USING gist (
    "student_id" "extensions".gist_uuid_ops WITH =,
    pg_catalog.daterange("effective_from", "effective_to", '[)') WITH &&
  ),
  CONSTRAINT "excl_enrolment_section_roll_no_overlap" EXCLUDE USING gist (
    "section_id" "extensions".gist_uuid_ops WITH =,
    pg_catalog.lower(pg_catalog.btrim("roll_no_in_section")) "extensions".gist_text_ops WITH =,
    pg_catalog.daterange("effective_from", "effective_to", '[)') WITH &&
  )
);

CREATE UNIQUE INDEX "uq_enrolments_active_roll_per_section"
  ON "student_enrolments"("section_id", pg_catalog.lower(pg_catalog.btrim("roll_no_in_section")))
  WHERE ("effective_to" IS NULL);

CREATE UNIQUE INDEX "uq_enrolments_transfer_idempotency"
  ON "student_enrolments"("student_id", "transfer_idempotency_key")
  WHERE ("transfer_idempotency_key" IS NOT NULL);

CREATE INDEX "idx_enrolments_section_dates"
  ON "student_enrolments"("section_id", "effective_from", "effective_to");

-- 1.18 student_parent_contacts
CREATE TABLE "student_parent_contacts" (
  "student_id"    UUID NOT NULL,
  "parent_name"   TEXT,
  "parent_phone"  TEXT,
  "updated_by_id" UUID NOT NULL,
  "created_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "student_parent_contacts_pkey" PRIMARY KEY ("student_id"),
  CONSTRAINT "student_parent_contacts_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "student_parent_contacts_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- ============================================================================
-- 2. Minimal SQL Privileges on the 18 M2 Tables for attendpro_rls_definer
--    (BYPASSRLS does NOT bypass table/column GRANTs on non-owned tables!)
-- ============================================================================
GRANT SELECT, INSERT ON "institution_profiles" TO attendpro_rls_definer;
GRANT SELECT, INSERT ON "attendance_status_definitions" TO attendpro_rls_definer;
GRANT SELECT ON "departments" TO attendpro_rls_definer;
GRANT SELECT, UPDATE ("status", "user_id", "role_assignment_id", "assigned_at", "valid_from", "valid_to", "updated_at")
  ON "department_hod_pointers" TO attendpro_rls_definer;
GRANT SELECT, INSERT ON "department_hod_histories" TO attendpro_rls_definer;
GRANT SELECT, UPDATE ("expiry_logged_at") ON "department_delegates" TO attendpro_rls_definer;
GRANT SELECT ON "programmes", "academic_years", "semesters", "sections", "section_subgroup_configs", "subjects", "subject_offerings", "faculty_allocations"
  TO attendpro_rls_definer;
-- Zero grants on holidays to attendpro_rls_definer
GRANT SELECT, INSERT ON "students" TO attendpro_rls_definer;
GRANT SELECT, INSERT, UPDATE ("student_user_id") ON "student_enrolments" TO attendpro_rls_definer;
GRANT INSERT ON "student_parent_contacts" TO attendpro_rls_definer;

-- ============================================================================
-- 3. 26 M2 SECURITY DEFINER Routines (#16-#41) owned by attendpro_rls_definer
--    #16-#28 callable by attendpro_app; #29-#41 trigger-only (EXECUTE revoked)
-- ============================================================================

-- #16 app_caller_has_active_role(p_role, p_scope_type, p_scope_id)
CREATE OR REPLACE FUNCTION public.app_caller_has_active_role(
  p_role public."Role",
  p_scope_type public."ScopeType",
  p_scope_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.role_assignments ra ON ra.user_id = u.id
    WHERE u.id = public.app_caller_user_id()
      AND u.status = 'ACTIVE'::public."UserStatus"
      AND public.app_caller_active_role() = p_role
      AND ra.role = p_role
      AND (p_scope_type IS NULL OR ra.scope_type = p_scope_type)
      AND (p_scope_id IS NULL OR ra.scope_id = p_scope_id)
      AND ra.revoked_at IS NULL
      AND ra.valid_from <= pg_catalog.now()
      AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
  );
$$;
ALTER FUNCTION public.app_caller_has_active_role(public."Role", public."ScopeType", UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_has_active_role(public."Role", public."ScopeType", UUID) FROM PUBLIC;

-- #17 app_section_department_id(p_section_id)
CREATE OR REPLACE FUNCTION public.app_section_department_id(p_section_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT s.department_id
  FROM public.sections s
  WHERE s.id = p_section_id;
$$;
ALTER FUNCTION public.app_section_department_id(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_section_department_id(UUID) FROM PUBLIC;

-- #18 app_offering_department_id(p_offering_id)
CREATE OR REPLACE FUNCTION public.app_offering_department_id(p_offering_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT s.department_id
  FROM public.subject_offerings so
  JOIN public.sections s ON s.id = so.section_id
  WHERE so.id = p_offering_id;
$$;
ALTER FUNCTION public.app_offering_department_id(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_offering_department_id(UUID) FROM PUBLIC;

-- #19 app_caller_has_delegate_capability(p_department_id, p_capability)
CREATE OR REPLACE FUNCTION public.app_caller_has_delegate_capability(
  p_department_id UUID,
  p_capability TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    p_department_id IS NOT NULL
    AND public.app_caller_active_role() IN ('FACULTY'::public."Role", 'INCHARGE'::public."Role")
    AND EXISTS (
      SELECT 1
      FROM public.users u_caller
      JOIN public.role_assignments ra_caller ON ra_caller.user_id = u_caller.id
      JOIN public.departments d ON d.id = p_department_id
      JOIN public.department_delegates dd ON dd.department_id = d.id AND dd.user_id = u_caller.id
      WHERE u_caller.id = public.app_caller_user_id()
        AND u_caller.status = 'ACTIVE'::public."UserStatus"
        AND ra_caller.role = public.app_caller_active_role()
        AND ra_caller.scope_type = 'DEPARTMENT'::public."ScopeType"
        AND ra_caller.scope_id = p_department_id
        AND ra_caller.revoked_at IS NULL
        AND ra_caller.valid_from <= pg_catalog.now()
        AND (ra_caller.valid_to IS NULL OR ra_caller.valid_to > pg_catalog.now())
        AND d.archived_at IS NULL
        AND dd.revoked_at IS NULL
        AND dd.valid_from <= (pg_catalog.timezone('UTC', pg_catalog.now()))::date
        AND dd.valid_to >= (pg_catalog.timezone('UTC', pg_catalog.now()))::date
        AND p_capability = ANY(dd.capabilities)
        -- Require live active HOD in p_department_id with required M1 permission ceiling
        AND EXISTS (
          SELECT 1
          FROM public.users u_hod
          JOIN public.role_assignments ra_hod ON ra_hod.user_id = u_hod.id
          WHERE u_hod.status = 'ACTIVE'::public."UserStatus"
            AND ra_hod.role = 'HOD'::public."Role"
            AND ra_hod.scope_type = 'DEPARTMENT'::public."ScopeType"
            AND ra_hod.scope_id = p_department_id
            AND ra_hod.revoked_at IS NULL
            AND ra_hod.valid_from <= pg_catalog.now()
            AND (ra_hod.valid_to IS NULL OR ra_hod.valid_to > pg_catalog.now())
        )
    );
$$;
ALTER FUNCTION public.app_caller_has_delegate_capability(UUID, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_has_delegate_capability(UUID, TEXT) FROM PUBLIC;

-- #20 app_caller_section_ids() (two-layer INCHARGE requires active M1 INCHARGE + explicit section binding; never dept role alone)
CREATE OR REPLACE FUNCTION public.app_caller_section_ids()
RETURNS UUID[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_today DATE := (pg_catalog.timezone('UTC', pg_catalog.now()))::date;
  v_ids UUID[];
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RETURN ARRAY[]::UUID[];
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.status = 'ACTIVE'::public."UserStatus"
  ) THEN
    RETURN ARRAY[]::UUID[];
  END IF;

  IF v_role = 'INCHARGE'::public."Role" THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT sec.id), ARRAY[]::UUID[])
    INTO v_ids
    FROM public.sections sec
    WHERE (sec.primary_incharge_id = v_uid OR sec.co_incharge_id = v_uid)
      AND EXISTS (
        SELECT 1
        FROM public.role_assignments ra
        WHERE ra.user_id = v_uid
          AND ra.role = 'INCHARGE'::public."Role"
          AND (
            (ra.scope_type = 'DEPARTMENT'::public."ScopeType" AND ra.scope_id = sec.department_id)
            OR (ra.scope_type = 'SECTION'::public."ScopeType" AND ra.scope_id = sec.id)
          )
          AND ra.revoked_at IS NULL
          AND ra.valid_from <= pg_catalog.now()
          AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
      );
    RETURN v_ids;
  ELSIF v_role = 'FACULTY'::public."Role" THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT so.section_id), ARRAY[]::UUID[])
    INTO v_ids
    FROM public.faculty_allocations fa
    JOIN public.subject_offerings so ON so.id = fa.subject_offering_id
    JOIN public.sections sec ON sec.id = so.section_id
    WHERE fa.faculty_user_id = v_uid
      AND fa.revoked_at IS NULL
      AND fa.valid_from <= v_today
      AND fa.valid_to >= v_today
      AND EXISTS (
        SELECT 1
        FROM public.role_assignments ra
        WHERE ra.user_id = v_uid
          AND ra.role = 'FACULTY'::public."Role"
          AND (
            (ra.scope_type = 'DEPARTMENT'::public."ScopeType" AND ra.scope_id = sec.department_id)
            OR (ra.scope_type = 'SECTION'::public."ScopeType" AND ra.scope_id = sec.id)
            OR (ra.scope_type = 'SUBJECT_OFFERING'::public."ScopeType" AND ra.scope_id = so.id)
          )
          AND ra.revoked_at IS NULL
          AND ra.valid_from <= pg_catalog.now()
          AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
      );
    RETURN v_ids;
  END IF;

  RETURN ARRAY[]::UUID[];
END;
$$;
ALTER FUNCTION public.app_caller_section_ids() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_section_ids() FROM PUBLIC;

-- #21 app_caller_visible_department_ids()
CREATE OR REPLACE FUNCTION public.app_caller_visible_department_ids()
RETURNS UUID[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_today DATE := (pg_catalog.timezone('UTC', pg_catalog.now()))::date;
  v_ids UUID[];
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR v_role IN ('EXAM_CELL'::public."Role", 'GUARDIAN'::public."Role") THEN
    RETURN ARRAY[]::UUID[];
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.status = 'ACTIVE'::public."UserStatus"
  ) THEN
    RETURN ARRAY[]::UUID[];
  END IF;

  IF v_role = 'HOD'::public."Role" THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT ra.scope_id), ARRAY[]::UUID[])
    INTO v_ids
    FROM public.role_assignments ra
    WHERE ra.user_id = v_uid
      AND ra.role = 'HOD'::public."Role"
      AND ra.scope_type = 'DEPARTMENT'::public."ScopeType"
      AND ra.scope_id IS NOT NULL
      AND ra.revoked_at IS NULL
      AND ra.valid_from <= pg_catalog.now()
      AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now());
    RETURN v_ids;
  ELSIF v_role = 'INCHARGE'::public."Role" THEN
    -- An active INCHARGE only sees departments containing sections explicitly bound to them OR granted via active overlay delegate
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT dept_id), ARRAY[]::UUID[])
    INTO v_ids
    FROM (
      SELECT sec.department_id AS dept_id
      FROM public.sections sec
      WHERE (sec.primary_incharge_id = v_uid OR sec.co_incharge_id = v_uid)
        AND EXISTS (
          SELECT 1 FROM public.role_assignments ra
          WHERE ra.user_id = v_uid AND ra.role = 'INCHARGE'::public."Role"
            AND ((ra.scope_type = 'DEPARTMENT'::public."ScopeType" AND ra.scope_id = sec.department_id)
              OR (ra.scope_type = 'SECTION'::public."ScopeType" AND ra.scope_id = sec.id))
            AND ra.revoked_at IS NULL AND ra.valid_from <= pg_catalog.now()
            AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
        )
      UNION
      SELECT dd.department_id AS dept_id
      FROM public.department_delegates dd
      WHERE dd.user_id = v_uid AND dd.revoked_at IS NULL
        AND dd.valid_from <= v_today AND dd.valid_to >= v_today
        AND EXISTS (
          SELECT 1 FROM public.role_assignments ra
          WHERE ra.user_id = v_uid AND ra.role = 'INCHARGE'::public."Role"
            AND ra.scope_type = 'DEPARTMENT'::public."ScopeType" AND ra.scope_id = dd.department_id
            AND ra.revoked_at IS NULL AND ra.valid_from <= pg_catalog.now()
            AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
        )
    ) q;
    RETURN v_ids;
  ELSIF v_role = 'FACULTY'::public."Role" THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT dept_id), ARRAY[]::UUID[])
    INTO v_ids
    FROM (
      SELECT sec.department_id AS dept_id
      FROM public.faculty_allocations fa
      JOIN public.subject_offerings so ON so.id = fa.subject_offering_id
      JOIN public.sections sec ON sec.id = so.section_id
      WHERE fa.faculty_user_id = v_uid
        AND fa.revoked_at IS NULL
        AND fa.valid_from <= v_today AND fa.valid_to >= v_today
        AND EXISTS (
          SELECT 1 FROM public.role_assignments ra
          WHERE ra.user_id = v_uid AND ra.role = 'FACULTY'::public."Role"
            AND ((ra.scope_type = 'DEPARTMENT'::public."ScopeType" AND ra.scope_id = sec.department_id)
              OR (ra.scope_type = 'SECTION'::public."ScopeType" AND ra.scope_id = sec.id)
              OR (ra.scope_type = 'SUBJECT_OFFERING'::public."ScopeType" AND ra.scope_id = so.id))
            AND ra.revoked_at IS NULL AND ra.valid_from <= pg_catalog.now()
            AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
        )
      UNION
      SELECT dd.department_id AS dept_id
      FROM public.department_delegates dd
      WHERE dd.user_id = v_uid AND dd.revoked_at IS NULL
        AND dd.valid_from <= v_today AND dd.valid_to >= v_today
        AND EXISTS (
          SELECT 1 FROM public.role_assignments ra
          WHERE ra.user_id = v_uid AND ra.role = 'FACULTY'::public."Role"
            AND ra.scope_type = 'DEPARTMENT'::public."ScopeType" AND ra.scope_id = dd.department_id
            AND ra.revoked_at IS NULL AND ra.valid_from <= pg_catalog.now()
            AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
        )
    ) q;
    RETURN v_ids;
  ELSIF v_role = 'STUDENT'::public."Role" THEN
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT sec.department_id), ARRAY[]::UUID[])
    INTO v_ids
    FROM public.student_enrolments se
    JOIN public.sections sec ON sec.id = se.section_id
    WHERE se.student_user_id = v_uid
      AND se.effective_from <= v_today
      AND (se.effective_to IS NULL OR se.effective_to > v_today)
      AND EXISTS (
        SELECT 1 FROM public.role_assignments ra
        WHERE ra.user_id = v_uid AND ra.role = 'STUDENT'::public."Role"
          AND ra.revoked_at IS NULL AND ra.valid_from <= pg_catalog.now()
          AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
      );
    RETURN v_ids;
  END IF;

  RETURN ARRAY[]::UUID[];
END;
$$;
ALTER FUNCTION public.app_caller_visible_department_ids() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_visible_department_ids() FROM PUBLIC;

-- #22 app_caller_student_visible(p_student_id) -- NEVER reads public.students!
CREATE OR REPLACE FUNCTION public.app_caller_student_visible(p_student_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_today DATE := (pg_catalog.timezone('UTC', pg_catalog.now()))::date;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR v_role IN ('EXAM_CELL'::public."Role", 'GUARDIAN'::public."Role") THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u WHERE u.id = v_uid AND u.status = 'ACTIVE'::public."UserStatus"
  ) THEN
    RETURN false;
  END IF;

  IF v_role IN ('MAIN_ADMIN'::public."Role", 'PRINCIPAL'::public."Role", 'AUDITOR'::public."Role") THEN
    RETURN public.app_caller_has_active_role(v_role, 'INSTITUTION'::public."ScopeType", NULL);
  ELSIF v_role = 'STUDENT'::public."Role" THEN
    RETURN EXISTS (
      SELECT 1 FROM public.student_enrolments se
      WHERE se.student_id = p_student_id AND se.student_user_id = v_uid
    ) AND public.app_caller_has_active_role('STUDENT'::public."Role", NULL, NULL);
  ELSIF v_role = 'HOD'::public."Role" THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.student_enrolments se
      JOIN public.sections sec ON sec.id = se.section_id
      WHERE se.student_id = p_student_id
        AND se.effective_from <= v_today
        AND (se.effective_to IS NULL OR se.effective_to > v_today)
        AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
    );
  ELSIF v_role = 'INCHARGE'::public."Role" THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.student_enrolments se
      JOIN public.sections sec ON sec.id = se.section_id
      WHERE se.student_id = p_student_id
        AND se.effective_from <= v_today
        AND (se.effective_to IS NULL OR se.effective_to > v_today)
        AND (
          (
            (public.app_caller_has_active_role('INCHARGE'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
              OR public.app_caller_has_active_role('INCHARGE'::public."Role", 'SECTION'::public."ScopeType", sec.id))
            AND (sec.primary_incharge_id = v_uid OR sec.co_incharge_id = v_uid)
          )
          OR public.app_caller_has_delegate_capability(sec.department_id, 'view_structure')
          OR public.app_caller_has_delegate_capability(sec.department_id, 'manage_student_profile')
          OR public.app_caller_has_delegate_capability(sec.department_id, 'transfer_student')
        )
    );
  ELSIF v_role = 'FACULTY'::public."Role" THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.student_enrolments se
      JOIN public.sections sec ON sec.id = se.section_id
      WHERE se.student_id = p_student_id
        AND se.effective_from <= v_today
        AND (se.effective_to IS NULL OR se.effective_to > v_today)
        AND (
          EXISTS (
            SELECT 1
            FROM public.subject_offerings so
            JOIN public.faculty_allocations fa ON fa.subject_offering_id = so.id
            WHERE so.section_id = sec.id
              AND fa.faculty_user_id = v_uid
              AND fa.revoked_at IS NULL
              AND fa.valid_from <= v_today
              AND fa.valid_to >= v_today
              AND (
                public.app_caller_has_active_role('FACULTY'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
                OR public.app_caller_has_active_role('FACULTY'::public."Role", 'SECTION'::public."ScopeType", sec.id)
                OR public.app_caller_has_active_role('FACULTY'::public."Role", 'SUBJECT_OFFERING'::public."ScopeType", so.id)
              )
          )
          OR public.app_caller_has_delegate_capability(sec.department_id, 'view_structure')
          OR public.app_caller_has_delegate_capability(sec.department_id, 'manage_student_profile')
          OR public.app_caller_has_delegate_capability(sec.department_id, 'transfer_student')
        )
    );
  END IF;

  RETURN false;
END;
$$;
ALTER FUNCTION public.app_caller_student_visible(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_student_visible(UUID) FROM PUBLIC;

-- #23 app_caller_student_can_update(p_student_id) -- NEVER reads public.students!
CREATE OR REPLACE FUNCTION public.app_caller_student_can_update(p_student_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_today DATE := (pg_catalog.timezone('UTC', pg_catalog.now()))::date;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RETURN false;
  END IF;

  IF v_role = 'MAIN_ADMIN'::public."Role" THEN
    RETURN public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL);
  ELSIF v_role = 'HOD'::public."Role" THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.student_enrolments se
      JOIN public.sections sec ON sec.id = se.section_id
      WHERE se.student_id = p_student_id
        AND se.effective_from <= v_today
        AND (se.effective_to IS NULL OR se.effective_to > v_today)
        AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
    );
  ELSIF v_role = 'INCHARGE'::public."Role" THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.student_enrolments se
      JOIN public.sections sec ON sec.id = se.section_id
      WHERE se.student_id = p_student_id
        AND se.effective_from <= v_today
        AND (se.effective_to IS NULL OR se.effective_to > v_today)
        AND (
          (
            (public.app_caller_has_active_role('INCHARGE'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
              OR public.app_caller_has_active_role('INCHARGE'::public."Role", 'SECTION'::public."ScopeType", sec.id))
            AND (sec.primary_incharge_id = v_uid OR sec.co_incharge_id = v_uid)
          )
          OR public.app_caller_has_delegate_capability(sec.department_id, 'manage_student_profile')
        )
    );
  ELSIF v_role = 'FACULTY'::public."Role" THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.student_enrolments se
      JOIN public.sections sec ON sec.id = se.section_id
      WHERE se.student_id = p_student_id
        AND se.effective_from <= v_today
        AND (se.effective_to IS NULL OR se.effective_to > v_today)
        AND public.app_caller_has_delegate_capability(sec.department_id, 'manage_student_profile')
    );
  END IF;

  RETURN false;
END;
$$;
ALTER FUNCTION public.app_caller_student_can_update(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_student_can_update(UUID) FROM PUBLIC;

-- #24 app_caller_can_access_student_parent_contact(p_student_id)
-- Reads NEITHER public.students NOR public.student_parent_contacts. Strictly MAIN_ADMIN, current HOD, current assigned INCHARGE.
CREATE OR REPLACE FUNCTION public.app_caller_can_access_student_parent_contact(p_student_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_today DATE := (pg_catalog.timezone('UTC', pg_catalog.now()))::date;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RETURN false;
  END IF;

  IF v_role = 'MAIN_ADMIN'::public."Role" THEN
    RETURN public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL);
  ELSIF v_role = 'HOD'::public."Role" THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.student_enrolments se
      JOIN public.sections sec ON sec.id = se.section_id
      WHERE se.student_id = p_student_id
        AND se.effective_from <= v_today
        AND (se.effective_to IS NULL OR se.effective_to > v_today)
        AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
    );
  ELSIF v_role = 'INCHARGE'::public."Role" THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.student_enrolments se
      JOIN public.sections sec ON sec.id = se.section_id
      WHERE se.student_id = p_student_id
        AND se.effective_from <= v_today
        AND (se.effective_to IS NULL OR se.effective_to > v_today)
        AND (
          public.app_caller_has_active_role('INCHARGE'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
          OR public.app_caller_has_active_role('INCHARGE'::public."Role", 'SECTION'::public."ScopeType", sec.id)
        )
        AND (sec.primary_incharge_id = v_uid OR sec.co_incharge_id = v_uid)
    );
  END IF;

  RETURN false;
END;
$$;
ALTER FUNCTION public.app_caller_can_access_student_parent_contact(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_can_access_student_parent_contact(UUID) FROM PUBLIC;

-- #25 app_init_institution_profile(...)
CREATE OR REPLACE FUNCTION public.app_init_institution_profile(
  p_institution_name TEXT,
  p_short_name TEXT,
  p_letterhead_header TEXT,
  p_letterhead_footer TEXT,
  p_working_days TEXT[],
  p_periods_per_day SMALLINT,
  p_baseline_effective_from DATE
)
RETURNS TABLE(ok BOOLEAN, status_code TEXT)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_exists BOOLEAN;
BEGIN
  IF NOT public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL) THEN
    RAISE EXCEPTION 'Forbidden: MAIN_ADMIN institution role required' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('inst_init'), 201);

  SELECT EXISTS(SELECT 1 FROM public.institution_profiles WHERE singleton_key = true) INTO v_exists;
  IF v_exists THEN
    INSERT INTO public.audit_events (actor_id, actor_role, entity_type, entity_id, action, reason, correlation_id)
    VALUES (
      v_uid, v_role, 'institution_profile', 'singleton', 'institution.init_rejected',
      'ALREADY_INITIALISED', pg_catalog.gen_random_uuid()::text
    );
    RETURN QUERY SELECT false, 'ALREADY_INITIALISED'::TEXT;
    RETURN;
  END IF;

  INSERT INTO public.institution_profiles (
    singleton_key, institution_name, short_name, letterhead_header, letterhead_footer,
    logo_storage_key, timezone, working_days, periods_per_day, updated_by_id
  ) VALUES (
    true, pg_catalog.btrim(p_institution_name), p_short_name, p_letterhead_header, p_letterhead_footer,
    NULL, NULL, p_working_days, p_periods_per_day, v_uid
  );

  INSERT INTO public.attendance_status_definitions
    (code, version_no, label, counts_as, weight, is_system_locked, effective_from, effective_to, created_by_id)
  VALUES
    ('PRESENT',      1, 'Present',      'ATTENDED', 1.00, false, p_baseline_effective_from, NULL, v_uid),
    ('LATE',         1, 'Late',         'ATTENDED', 1.00, false, p_baseline_effective_from, NULL, v_uid),
    ('LEFT_EARLY',   1, 'Left Early',   'ATTENDED', 1.00, false, p_baseline_effective_from, NULL, v_uid),
    ('OD',           1, 'On Duty',      'ATTENDED', 1.00, false, p_baseline_effective_from, NULL, v_uid),
    ('EXCUSED',      1, 'Excused',      'EXCLUDED', NULL, false, p_baseline_effective_from, NULL, v_uid),
    ('ABSENT',       1, 'Absent',       'ABSENT',   NULL, false, p_baseline_effective_from, NULL, v_uid),
    ('NOT_RECORDED', 1, 'Not Recorded', 'BLOCKING', NULL, true,  p_baseline_effective_from, NULL, v_uid);

  INSERT INTO public.audit_events (
    actor_id, actor_role, entity_type, entity_id, action, new_json, correlation_id
  ) VALUES (
    v_uid,
    v_role,
    'institution_profile',
    'singleton',
    'institution.initialised',
    pg_catalog.jsonb_build_object(
      'institutionName', pg_catalog.btrim(p_institution_name),
      'periodsPerDay', p_periods_per_day,
      'baselineEffectiveFrom', p_baseline_effective_from,
      'timezone', NULL
    ),
    pg_catalog.gen_random_uuid()::text
  );

  RETURN QUERY SELECT true, 'INITIALISED'::TEXT;
END;
$$;
ALTER FUNCTION public.app_init_institution_profile(TEXT, TEXT, TEXT, TEXT, TEXT[], SMALLINT, DATE) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_init_institution_profile(TEXT, TEXT, TEXT, TEXT, TEXT[], SMALLINT, DATE) FROM PUBLIC;

-- #26 app_mark_delegate_expired_and_audit(p_delegate_id)
CREATE OR REPLACE FUNCTION public.app_mark_delegate_expired_and_audit(p_delegate_id UUID)
RETURNS TABLE(recorded BOOLEAN, status_code TEXT)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_today DATE := (pg_catalog.timezone('UTC', pg_catalog.now()))::date;
  v_row public.department_delegates%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthenticated delegate expiry audit call' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_row
  FROM public.department_delegates dd
  WHERE dd.id = p_delegate_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'NOT_FOUND'::TEXT;
    RETURN;
  END IF;

  -- Caller may only log expiry on own grant or department HOD / MAIN_ADMIN
  IF v_row.user_id <> v_uid
     AND v_role <> 'MAIN_ADMIN'::public."Role"
     AND NOT EXISTS (
       SELECT 1 FROM public.role_assignments ra
       WHERE ra.user_id = v_uid AND ra.role = 'HOD'::public."Role"
         AND ra.scope_type = 'DEPARTMENT'::public."ScopeType"
         AND ra.scope_id = v_row.department_id
         AND ra.revoked_at IS NULL
     ) THEN
    RAISE EXCEPTION 'Forbidden delegate expiry call' USING ERRCODE = '42501';
  END IF;

  IF v_row.expiry_logged_at IS NOT NULL THEN
    RETURN QUERY SELECT false, 'ALREADY_RECORDED'::TEXT;
    RETURN;
  END IF;

  IF v_row.revoked_at IS NOT NULL OR v_today <= v_row.valid_to THEN
    RETURN QUERY SELECT false, 'NOT_EXPIRED'::TEXT;
    RETURN;
  END IF;

  UPDATE public.department_delegates
  SET expiry_logged_at = pg_catalog.now()
  WHERE id = v_row.id
    AND expiry_logged_at IS NULL;

  IF FOUND THEN
    INSERT INTO public.audit_events (
      actor_id, actor_role, entity_type, entity_id, scope_department_id, action, new_json, correlation_id
    ) VALUES (
      v_row.user_id,
      v_role,
      'department_delegate',
      v_row.id::text,
      v_row.department_id,
      'delegate.expired',
      pg_catalog.jsonb_build_object('validTo', v_row.valid_to, 'detectedAtUtcDate', v_today),
      pg_catalog.gen_random_uuid()::text
    );
    RETURN QUERY SELECT true, 'EXPIRED_RECORDED'::TEXT;
  ELSE
    RETURN QUERY SELECT false, 'ALREADY_RECORDED'::TEXT;
  END IF;
END;
$$;
ALTER FUNCTION public.app_mark_delegate_expired_and_audit(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_mark_delegate_expired_and_audit(UUID) FROM PUBLIC;

-- #27 app_reconcile_stale_hod_pointer(p_department_id, p_reason)
CREATE OR REPLACE FUNCTION public.app_reconcile_stale_hod_pointer(
  p_department_id UUID,
  p_reason TEXT
)
RETURNS TABLE(reconciled BOOLEAN, status_code TEXT)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_ptr public.department_hod_pointers%ROWTYPE;
  v_ra public.role_assignments%ROWTYPE;
  v_u_status public."UserStatus";
  v_is_live BOOLEAN;
  v_event_type TEXT;
  v_clean_reason TEXT := COALESCE(NULLIF(pg_catalog.btrim(p_reason), ''), 'Reconciled stale HOD pointer');
BEGIN
  IF NOT public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL) THEN
    RAISE EXCEPTION 'Forbidden: MAIN_ADMIN required to reconcile HOD pointer' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ptr
  FROM public.department_hod_pointers
  WHERE department_id = p_department_id
  FOR UPDATE;

  IF NOT FOUND OR v_ptr.status = 'VACANT' THEN
    RETURN QUERY SELECT false, 'ALREADY_VACANT'::TEXT;
    RETURN;
  END IF;

  SELECT * INTO v_ra
  FROM public.role_assignments
  WHERE id = v_ptr.role_assignment_id;

  SELECT status INTO v_u_status
  FROM public.users
  WHERE id = v_ptr.user_id;

  v_is_live := FOUND
    AND v_u_status = 'ACTIVE'::public."UserStatus"
    AND v_ra.role = 'HOD'::public."Role"
    AND v_ra.scope_type = 'DEPARTMENT'::public."ScopeType"
    AND v_ra.scope_id = p_department_id
    AND v_ra.revoked_at IS NULL
    AND v_ra.valid_from <= pg_catalog.now()
    AND (v_ra.valid_to IS NULL OR v_ra.valid_to > pg_catalog.now());

  IF v_is_live THEN
    RETURN QUERY SELECT false, 'STILL_ACTIVE'::TEXT;
    RETURN;
  END IF;

  IF v_ra.revoked_at IS NOT NULL OR v_u_status <> 'ACTIVE'::public."UserStatus" THEN
    v_event_type := 'REVOKED';
  ELSE
    v_event_type := 'EXPIRED';
  END IF;

  UPDATE public.department_hod_pointers
  SET status = 'VACANT',
      user_id = NULL,
      role_assignment_id = NULL,
      assigned_at = NULL,
      valid_from = NULL,
      valid_to = NULL,
      updated_at = pg_catalog.now()
  WHERE department_id = p_department_id;

  INSERT INTO public.department_hod_histories (
    department_id, user_id, role_assignment_id, event_type,
    effective_from, effective_to, reason, actor_id
  ) VALUES (
    p_department_id,
    v_ptr.user_id,
    v_ptr.role_assignment_id,
    v_event_type,
    v_ptr.valid_from,
    (pg_catalog.timezone('UTC', pg_catalog.now()))::date,
    v_clean_reason,
    v_uid
  );

  INSERT INTO public.audit_events (
    actor_id, actor_role, entity_type, entity_id, scope_department_id, action, reason, new_json, correlation_id
  ) VALUES (
    v_uid, v_role, 'department_hod_pointer', p_department_id::text, p_department_id,
    'hod.reconciled', v_clean_reason,
    pg_catalog.jsonb_build_object('previousUserId', v_ptr.user_id, 'eventType', v_event_type),
    pg_catalog.gen_random_uuid()::text
  );

  RETURN QUERY SELECT true, 'RECONCILED_TO_VACANT'::TEXT;
END;
$$;
ALTER FUNCTION public.app_reconcile_stale_hod_pointer(UUID, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_reconcile_stale_hod_pointer(UUID, TEXT) FROM PUBLIC;

-- #28 app_create_student_with_initial_enrolment(...)
CREATE OR REPLACE FUNCTION public.app_create_student_with_initial_enrolment(
  p_admission_no TEXT,
  p_full_name TEXT,
  p_email TEXT,
  p_phone TEXT,
  p_status TEXT,
  p_section_id UUID,
  p_roll_no_in_section TEXT,
  p_effective_from DATE,
  p_parent_name TEXT DEFAULT NULL,
  p_parent_phone TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := public.app_caller_user_id();
  v_role public."Role" := public.app_caller_active_role();
  v_sec public.sections%ROWTYPE;
  v_can_onboard BOOLEAN := false;
  v_can_write_parent BOOLEAN := false;
  v_student_id UUID;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL THEN
    RAISE EXCEPTION 'Unauthenticated student onboarding' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_sec
  FROM public.sections s
  WHERE s.id = p_section_id
    AND s.archived_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target section does not exist or is archived' USING ERRCODE = '23514';
  END IF;

  IF public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL) THEN
    v_can_onboard := true;
    v_can_write_parent := true;
  ELSIF v_role = 'HOD'::public."Role"
    AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", v_sec.department_id) THEN
    v_can_onboard := true;
    v_can_write_parent := true;
  ELSIF public.app_caller_has_delegate_capability(v_sec.department_id, 'manage_student_profile') THEN
    v_can_onboard := true;
    -- Ordinary manage_student_profile delegates cannot write parent contact unless ALSO assigned section INCHARGE
    IF v_role = 'INCHARGE'::public."Role"
      AND (
        public.app_caller_has_active_role('INCHARGE'::public."Role", 'DEPARTMENT'::public."ScopeType", v_sec.department_id)
        OR public.app_caller_has_active_role('INCHARGE'::public."Role", 'SECTION'::public."ScopeType", v_sec.id)
      )
      AND (v_sec.primary_incharge_id = v_uid OR v_sec.co_incharge_id = v_uid) THEN
      v_can_write_parent := true;
    END IF;
  END IF;

  IF NOT v_can_onboard THEN
    RAISE EXCEPTION 'Forbidden: caller lacks permission to onboard student in target section' USING ERRCODE = '42501';
  END IF;

  IF (p_parent_name IS NOT NULL OR p_parent_phone IS NOT NULL) AND NOT v_can_write_parent THEN
    RAISE EXCEPTION 'Forbidden: parent contact fields restricted to MAIN_ADMIN, dept HOD, or section INCHARGE' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.students (admission_no, full_name, email, phone, status)
  VALUES (
    pg_catalog.btrim(p_admission_no),
    pg_catalog.btrim(p_full_name),
    NULLIF(pg_catalog.btrim(p_email), ''),
    NULLIF(pg_catalog.btrim(p_phone), ''),
    COALESCE(p_status, 'ACTIVE')
  )
  RETURNING id INTO v_student_id;

  INSERT INTO public.student_enrolments (
    student_id, student_user_id, section_id, roll_no_in_section, effective_from, created_by_id
  ) VALUES (
    v_student_id, NULL, p_section_id, pg_catalog.btrim(p_roll_no_in_section), p_effective_from, v_uid
  );

  IF p_parent_name IS NOT NULL OR p_parent_phone IS NOT NULL THEN
    INSERT INTO public.student_parent_contacts (student_id, parent_name, parent_phone, updated_by_id)
    VALUES (
      v_student_id,
      NULLIF(pg_catalog.btrim(p_parent_name), ''),
      NULLIF(pg_catalog.btrim(p_parent_phone), ''),
      v_uid
    );
  END IF;

  RETURN v_student_id;
END;
$$;
ALTER FUNCTION public.app_create_student_with_initial_enrolment(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_create_student_with_initial_enrolment(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, TEXT) FROM PUBLIC;

-- #29 trg_validate_enrolment_student_user() -- Trigger-only (closes MATCH SIMPLE NULL hole)
CREATE OR REPLACE FUNCTION public.trg_validate_enrolment_student_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_student_user_id UUID;
BEGIN
  SELECT s.user_id INTO v_student_user_id
  FROM public.students s
  WHERE s.id = NEW.student_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced student does not exist' USING ERRCODE = '23503';
  END IF;

  IF NEW.student_user_id IS DISTINCT FROM v_student_user_id THEN
    RAISE EXCEPTION 'student_enrolments.student_user_id must match students.user_id exactly' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_validate_enrolment_student_user() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_enrolment_student_user() FROM PUBLIC;

-- #30 trg_sync_enrolment_student_user() -- Trigger-only (syncs NULL -> UUID links too)
CREATE OR REPLACE FUNCTION public.trg_sync_enrolment_student_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  UPDATE public.student_enrolments
  SET student_user_id = NEW.user_id
  WHERE student_id = NEW.id
    AND student_user_id IS DISTINCT FROM NEW.user_id;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_sync_enrolment_student_user() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_sync_enrolment_student_user() FROM PUBLIC;

-- #31 trg_validate_enrolment_write() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_validate_enrolment_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_sec public.sections%ROWTYPE;
  v_sem public.semesters%ROWTYPE;
  v_role public."Role" := public.app_caller_active_role();
  v_has_delegate_profile BOOLEAN := false;
  v_has_delegate_transfer BOOLEAN := false;
BEGIN
  -- Nested cascade from students.user_id sync (#30 / FK cascade): verify only student_user_id changed
  IF TG_OP = 'UPDATE' AND pg_catalog.pg_trigger_depth() > 1 THEN
    IF NEW.student_id = OLD.student_id
       AND NEW.section_id = OLD.section_id
       AND NEW.roll_no_in_section = OLD.roll_no_in_section
       AND NEW.effective_from = OLD.effective_from
       AND NEW.effective_to IS NOT DISTINCT FROM OLD.effective_to
       AND NEW.transfer_reason IS NOT DISTINCT FROM OLD.transfer_reason
       AND NEW.transfer_idempotency_key IS NOT DISTINCT FROM OLD.transfer_idempotency_key
       AND NEW.created_by_id = OLD.created_by_id
       AND NEW.created_at = OLD.created_at THEN
      RETURN NEW;
    END IF;
  END IF;

  SELECT * INTO v_sec FROM public.sections WHERE id = NEW.section_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Section does not exist' USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_sem FROM public.semesters WHERE id = v_sec.semester_id;

  IF TG_OP = 'INSERT' THEN
    IF v_sec.archived_at IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot enrol student into an archived section' USING ERRCODE = '23514';
    END IF;
    IF NEW.effective_from < v_sem.start_date OR NEW.effective_from > v_sem.end_date THEN
      RAISE EXCEPTION 'Enrolment effective_from must fall within section semester bounds' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.student_id <> OLD.student_id
       OR NEW.section_id <> OLD.section_id
       OR NEW.effective_from <> OLD.effective_from
       OR NEW.created_by_id <> OLD.created_by_id
       OR NEW.created_at <> OLD.created_at
       OR NEW.student_user_id IS DISTINCT FROM OLD.student_user_id THEN
      RAISE EXCEPTION 'Immutable enrolment identity or start fields cannot be mutated via UPDATE' USING ERRCODE = '23514';
    END IF;
    IF NEW.effective_to IS NOT NULL AND NEW.effective_to <= OLD.effective_from THEN
      RAISE EXCEPTION 'Enrolment effective_to must be strictly greater than effective_from' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF v_role = 'INCHARGE'::public."Role" THEN
    v_has_delegate_profile := public.app_caller_has_delegate_capability(v_sec.department_id, 'manage_student_profile');
    v_has_delegate_transfer := public.app_caller_has_delegate_capability(v_sec.department_id, 'transfer_student');
    IF NOT v_has_delegate_profile AND NOT v_has_delegate_transfer THEN
      IF TG_OP = 'INSERT' THEN
        RAISE EXCEPTION 'Plain INCHARGE cannot insert student_enrolments' USING ERRCODE = '23514';
      END IF;
      IF NEW.effective_to IS DISTINCT FROM OLD.effective_to
         OR NEW.transfer_reason IS DISTINCT FROM OLD.transfer_reason
         OR NEW.transfer_idempotency_key IS DISTINCT FROM OLD.transfer_idempotency_key
         OR OLD.effective_to IS NOT NULL THEN
        RAISE EXCEPTION 'Plain INCHARGE may only edit roll_no_in_section on an open assigned section enrolment' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_validate_enrolment_write() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_enrolment_write() FROM PUBLIC;

-- #32 trg_validate_section_incharge() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_validate_section_incharge()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_valid BOOLEAN;
BEGIN
  IF NEW.primary_incharge_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.users u
      JOIN public.role_assignments ra ON ra.user_id = u.id
      WHERE u.id = NEW.primary_incharge_id
        AND u.status = 'ACTIVE'::public."UserStatus"
        AND ra.role = 'INCHARGE'::public."Role"
        AND (
          (ra.scope_type = 'DEPARTMENT'::public."ScopeType" AND ra.scope_id = NEW.department_id)
          OR (ra.scope_type = 'SECTION'::public."ScopeType" AND ra.scope_id = NEW.id)
        )
        AND ra.revoked_at IS NULL
        AND ra.valid_from <= pg_catalog.now()
        AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
    ) INTO v_valid;
    IF NOT v_valid THEN
      RAISE EXCEPTION 'primary_incharge_id must hold an ACTIVE M1 INCHARGE assignment in the target department' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.co_incharge_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.users u
      JOIN public.role_assignments ra ON ra.user_id = u.id
      WHERE u.id = NEW.co_incharge_id
        AND u.status = 'ACTIVE'::public."UserStatus"
        AND ra.role = 'INCHARGE'::public."Role"
        AND (
          (ra.scope_type = 'DEPARTMENT'::public."ScopeType" AND ra.scope_id = NEW.department_id)
          OR (ra.scope_type = 'SECTION'::public."ScopeType" AND ra.scope_id = NEW.id)
        )
        AND ra.revoked_at IS NULL
        AND ra.valid_from <= pg_catalog.now()
        AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
    ) INTO v_valid;
    IF NOT v_valid THEN
      RAISE EXCEPTION 'co_incharge_id must hold an ACTIVE M1 INCHARGE assignment in the target department' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_validate_section_incharge() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_section_incharge() FROM PUBLIC;

-- #33 trg_validate_hod_pointer() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_validate_hod_pointer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_ra public.role_assignments%ROWTYPE;
  v_u_status public."UserStatus";
  v_expected_from DATE;
  v_expected_to DATE;
BEGIN
  IF NEW.status = 'VACANT' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_ra
  FROM public.role_assignments
  WHERE id = NEW.role_assignment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced HOD role_assignment does not exist' USING ERRCODE = '23514';
  END IF;

  SELECT status INTO v_u_status
  FROM public.users
  WHERE id = NEW.user_id;

  IF NOT FOUND OR v_u_status <> 'ACTIVE'::public."UserStatus" THEN
    RAISE EXCEPTION 'HOD user must exist with ACTIVE status' USING ERRCODE = '23514';
  END IF;

  IF v_ra.user_id <> NEW.user_id
     OR v_ra.role <> 'HOD'::public."Role"
     OR v_ra.scope_type <> 'DEPARTMENT'::public."ScopeType"
     OR v_ra.scope_id <> NEW.department_id
     OR v_ra.revoked_at IS NOT NULL
     OR v_ra.valid_from > pg_catalog.now()
     OR (v_ra.valid_to IS NOT NULL AND v_ra.valid_to <= pg_catalog.now()) THEN
    RAISE EXCEPTION 'HOD pointer must reference a live, matching DEPARTMENT-scoped M1 HOD assignment' USING ERRCODE = '23514';
  END IF;

  v_expected_from := (pg_catalog.timezone('UTC', v_ra.valid_from))::date;
  v_expected_to := CASE WHEN v_ra.valid_to IS NULL THEN NULL ELSE (pg_catalog.timezone('UTC', v_ra.valid_to))::date END;

  IF NEW.valid_from IS DISTINCT FROM v_expected_from OR NEW.valid_to IS DISTINCT FROM v_expected_to THEN
    RAISE EXCEPTION 'HOD pointer valid_from/valid_to must match UTC date projection of M1 role_assignments' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_validate_hod_pointer() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_hod_pointer() FROM PUBLIC;

-- #34 trg_hod_history_immutable() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_hod_history_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'department_hod_histories is strictly append-only; UPDATE and DELETE are prohibited' USING ERRCODE = '23514';
END;
$$;
ALTER FUNCTION public.trg_hod_history_immutable() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_hod_history_immutable() FROM PUBLIC;

-- #35 trg_attendance_status_immutable() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_attendance_status_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attendance_status_definitions rows cannot be deleted' USING ERRCODE = '23514';
  END IF;

  IF OLD.code = 'NOT_RECORDED' OR OLD.is_system_locked = true THEN
    RAISE EXCEPTION 'NOT_RECORDED system-locked status definition cannot be modified' USING ERRCODE = '23514';
  END IF;

  IF OLD.effective_to IS NOT NULL THEN
    RAISE EXCEPTION 'Closed historical status versions are immutable' USING ERRCODE = '23514';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.version_no IS DISTINCT FROM OLD.version_no
     OR NEW.label IS DISTINCT FROM OLD.label
     OR NEW.counts_as IS DISTINCT FROM OLD.counts_as
     OR NEW.weight IS DISTINCT FROM OLD.weight
     OR NEW.is_system_locked IS DISTINCT FROM OLD.is_system_locked
     OR NEW.effective_from IS DISTINCT FROM OLD.effective_from
     OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'All 9 historical status fields are immutable' USING ERRCODE = '23514';
  END IF;

  IF NEW.effective_to IS NULL OR NEW.effective_to <= OLD.effective_from THEN
    RAISE EXCEPTION 'Open status tail UPDATE may only set effective_to > effective_from' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_attendance_status_immutable() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_attendance_status_immutable() FROM PUBLIC;

-- #36 trg_validate_status_version_contiguity() -- Trigger-only DEFERRABLE INITIALLY DEFERRED FOR EACH ROW CONSTRAINT TRIGGER
CREATE OR REPLACE FUNCTION public.trg_validate_status_version_contiguity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_code TEXT := COALESCE(NEW.code, OLD.code);
  v_prev_to DATE;
  v_open_count INTEGER := 0;
  v_row_count INTEGER := 0;
  v_rec RECORD;
BEGIN
  IF v_code IS NULL THEN
    RETURN NULL;
  END IF;

  FOR v_rec IN
    SELECT version_no, effective_from, effective_to
    FROM public.attendance_status_definitions
    WHERE code = v_code
    ORDER BY version_no ASC
  LOOP
    v_row_count := v_row_count + 1;
    IF v_rec.version_no <> v_row_count THEN
      RAISE EXCEPTION 'Non-contiguous status version_no for code % (expected %, got %)', v_code, v_row_count, v_rec.version_no USING ERRCODE = '23514';
    END IF;

    IF v_row_count > 1 THEN
      IF v_prev_to IS NULL OR v_prev_to <> v_rec.effective_from THEN
        RAISE EXCEPTION 'Status version chain gap/overlap for code % (prev_to=%, next_from=%)', v_code, v_prev_to, v_rec.effective_from USING ERRCODE = '23514';
      END IF;
    END IF;

    IF v_rec.effective_to IS NULL THEN
      v_open_count := v_open_count + 1;
    END IF;

    v_prev_to := v_rec.effective_to;
  END LOOP;

  IF v_row_count = 0 OR v_open_count <> 1 OR v_prev_to IS NOT NULL THEN
    RAISE EXCEPTION 'Status code % must retain contiguous versions ending with strictly 1 open tail (count=%, open=%)', v_code, v_row_count, v_open_count USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;
ALTER FUNCTION public.trg_validate_status_version_contiguity() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_status_version_contiguity() FROM PUBLIC;

-- #37 trg_validate_semester_dates_within_year() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_validate_semester_dates_within_year()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_yr_start DATE;
  v_yr_end DATE;
BEGIN
  SELECT start_date, end_date INTO v_yr_start, v_yr_end
  FROM public.academic_years
  WHERE id = NEW.academic_year_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Academic year not found' USING ERRCODE = '23503';
  END IF;

  IF NEW.start_date < v_yr_start OR NEW.end_date > v_yr_end THEN
    RAISE EXCEPTION 'Semester dates (%..%) must fall within academic year (%..%)', NEW.start_date, NEW.end_date, v_yr_start, v_yr_end USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_validate_semester_dates_within_year() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_semester_dates_within_year() FROM PUBLIC;

-- #38 trg_validate_subject_programme() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_validate_subject_programme()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_prog_dept UUID;
BEGIN
  IF NEW.programme_id IS NOT NULL THEN
    SELECT department_id INTO v_prog_dept FROM public.programmes WHERE id = NEW.programme_id;
    IF NOT FOUND OR v_prog_dept <> NEW.department_id THEN
      RAISE EXCEPTION 'Subject programme must belong to the same department' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_validate_subject_programme() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_subject_programme() FROM PUBLIC;

-- #39 trg_validate_offering_academic_alignment() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_validate_offering_academic_alignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_sec public.sections%ROWTYPE;
  v_sub public.subjects%ROWTYPE;
  v_has_subgroup BOOLEAN;
BEGIN
  SELECT * INTO v_sec FROM public.sections WHERE id = NEW.section_id;
  SELECT * INTO v_sub FROM public.subjects WHERE id = NEW.subject_id;

  IF v_sec.id IS NULL OR v_sub.id IS NULL THEN
    RAISE EXCEPTION 'Section or subject missing' USING ERRCODE = '23503';
  END IF;

  IF v_sec.archived_at IS NOT NULL OR v_sub.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot create offering for archived section or subject' USING ERRCODE = '23514';
  END IF;

  IF v_sec.department_id <> v_sub.department_id THEN
    RAISE EXCEPTION 'Subject offering department mismatch between section and subject' USING ERRCODE = '23514';
  END IF;

  IF v_sub.programme_id IS NOT NULL AND v_sub.programme_id <> v_sec.programme_id THEN
    RAISE EXCEPTION 'Subject programme mismatch against section programme' USING ERRCODE = '23514';
  END IF;

  IF NEW.subgroup_code IN ('BATCH_A', 'BATCH_B') THEN
    SELECT EXISTS(SELECT 1 FROM public.section_subgroup_configs WHERE section_id = NEW.section_id)
    INTO v_has_subgroup;
    IF NOT v_has_subgroup THEN
      RAISE EXCEPTION 'Section subgroup configuration must exist before creating BATCH_A or BATCH_B offering' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_validate_offering_academic_alignment() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_offering_academic_alignment() FROM PUBLIC;

-- #40 trg_validate_faculty_allocation_dates() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_validate_faculty_allocation_dates()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_sec public.sections%ROWTYPE;
  v_sem public.semesters%ROWTYPE;
  v_eligible BOOLEAN;
BEGIN
  SELECT sec.* INTO v_sec
  FROM public.subject_offerings so
  JOIN public.sections sec ON sec.id = so.section_id
  WHERE so.id = NEW.subject_offering_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subject offering not found' USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_sem FROM public.semesters WHERE id = v_sec.semester_id;

  IF NEW.valid_from < v_sem.start_date OR NEW.valid_to > v_sem.end_date THEN
    RAISE EXCEPTION 'Faculty allocation dates must fall within parent semester bounds (%..%)', v_sem.start_date, v_sem.end_date USING ERRCODE = '23514';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.role_assignments ra ON ra.user_id = u.id
    WHERE u.id = NEW.faculty_user_id
      AND u.status = 'ACTIVE'::public."UserStatus"
      AND ra.role IN ('FACULTY'::public."Role", 'INCHARGE'::public."Role", 'HOD'::public."Role")
      AND ra.scope_type = 'DEPARTMENT'::public."ScopeType"
      AND ra.scope_id = v_sec.department_id
      AND ra.revoked_at IS NULL
      AND ra.valid_from <= pg_catalog.now()
      AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
  ) INTO v_eligible;

  IF NOT v_eligible THEN
    RAISE EXCEPTION 'Allocated faculty must hold an ACTIVE teaching role inside the section department' USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_validate_faculty_allocation_dates() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_faculty_allocation_dates() FROM PUBLIC;

-- #41 trg_validate_delegate_grant() -- Trigger-only
CREATE OR REPLACE FUNCTION public.trg_validate_delegate_grant()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_grantee_ok BOOLEAN;
  v_grantor_ok BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.users u
      JOIN public.role_assignments ra ON ra.user_id = u.id
      WHERE u.id = NEW.user_id
        AND u.status = 'ACTIVE'::public."UserStatus"
        AND ra.role IN ('FACULTY'::public."Role", 'INCHARGE'::public."Role")
        AND ra.scope_type = 'DEPARTMENT'::public."ScopeType"
        AND ra.scope_id = NEW.department_id
        AND ra.revoked_at IS NULL
        AND ra.valid_from <= pg_catalog.now()
        AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
    ) INTO v_grantee_ok;

    IF NOT v_grantee_ok THEN
      RAISE EXCEPTION 'Delegate grantee must hold an ACTIVE DEPARTMENT FACULTY or INCHARGE assignment in the target department' USING ERRCODE = '23514';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.users u
      JOIN public.role_assignments ra ON ra.user_id = u.id
      WHERE u.id = NEW.granted_by_hod_user_id
        AND u.status = 'ACTIVE'::public."UserStatus"
        AND (
          (ra.role = 'HOD'::public."Role" AND ra.scope_type = 'DEPARTMENT'::public."ScopeType" AND ra.scope_id = NEW.department_id)
          OR (ra.role = 'MAIN_ADMIN'::public."Role" AND ra.scope_type = 'INSTITUTION'::public."ScopeType")
        )
        AND ra.revoked_at IS NULL
        AND ra.valid_from <= pg_catalog.now()
        AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
    ) INTO v_grantor_ok;

    IF NOT v_grantor_ok THEN
      RAISE EXCEPTION 'Delegate grantor must hold an ACTIVE HOD (department) or MAIN_ADMIN assignment' USING ERRCODE = '23514';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.department_id IS DISTINCT FROM OLD.department_id
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.granted_by_hod_user_id IS DISTINCT FROM OLD.granted_by_hod_user_id
       OR NEW.capabilities IS DISTINCT FROM OLD.capabilities
       OR NEW.valid_from IS DISTINCT FROM OLD.valid_from
       OR NEW.valid_to IS DISTINCT FROM OLD.valid_to
       OR NEW.reason IS DISTINCT FROM OLD.reason
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Grant terms in department_delegates are immutable; only revocation or expiry_logged_at may mutate' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
ALTER FUNCTION public.trg_validate_delegate_grant() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.trg_validate_delegate_grant() FROM PUBLIC;

-- Attach triggers (#29-#41)
CREATE TRIGGER trg_enrolments_validate_student_user
  BEFORE INSERT OR UPDATE ON "student_enrolments"
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_enrolment_student_user();

CREATE TRIGGER trg_students_sync_enrolment_user
  AFTER UPDATE OF "user_id" ON "students"
  FOR EACH ROW EXECUTE FUNCTION public.trg_sync_enrolment_student_user();

CREATE TRIGGER trg_enrolments_validate_write
  BEFORE INSERT OR UPDATE ON "student_enrolments"
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_enrolment_write();

CREATE TRIGGER trg_sections_validate_incharge
  BEFORE INSERT OR UPDATE ON "sections"
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_section_incharge();

CREATE TRIGGER trg_hod_pointers_validate
  BEFORE INSERT OR UPDATE ON "department_hod_pointers"
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_hod_pointer();

CREATE TRIGGER trg_hod_histories_immutable
  BEFORE UPDATE OR DELETE ON "department_hod_histories"
  FOR EACH ROW EXECUTE FUNCTION public.trg_hod_history_immutable();

CREATE TRIGGER trg_attendance_status_immutable_tg
  BEFORE UPDATE OR DELETE ON "attendance_status_definitions"
  FOR EACH ROW EXECUTE FUNCTION public.trg_attendance_status_immutable();

CREATE CONSTRAINT TRIGGER trg_attendance_status_contiguity_tg
  AFTER INSERT OR UPDATE OR DELETE ON "attendance_status_definitions"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_status_version_contiguity();

CREATE TRIGGER trg_semesters_validate_dates
  BEFORE INSERT OR UPDATE ON "semesters"
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_semester_dates_within_year();

CREATE TRIGGER trg_subjects_validate_programme
  BEFORE INSERT OR UPDATE ON "subjects"
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_subject_programme();

CREATE TRIGGER trg_offerings_validate_alignment
  BEFORE INSERT OR UPDATE ON "subject_offerings"
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_offering_academic_alignment();

CREATE TRIGGER trg_allocations_validate_dates
  BEFORE INSERT OR UPDATE ON "faculty_allocations"
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_faculty_allocation_dates();

CREATE TRIGGER trg_delegates_validate_grant
  BEFORE INSERT OR UPDATE ON "department_delegates"
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_delegate_grant();

-- Function EXECUTE grants strictly on #16-#28 to attendpro_app (#29-#41 remain ungranted)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'attendpro_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_caller_has_active_role(public."Role", public."ScopeType", UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_section_department_id(UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_offering_department_id(UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_has_delegate_capability(UUID, TEXT) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_section_ids() TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_visible_department_ids() TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_student_visible(UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_student_can_update(UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_can_access_student_parent_contact(UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_init_institution_profile(TEXT, TEXT, TEXT, TEXT, TEXT[], SMALLINT, DATE) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_mark_delegate_expired_and_audit(UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_reconcile_stale_hod_pointer(UUID, TEXT) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_create_student_with_initial_enrolment(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, DATE, TEXT, TEXT) TO attendpro_app;
  END IF;
END
$$;

-- ============================================================================
-- 4. ENABLE + FORCE ROW LEVEL SECURITY on All 18 M2 Tables (EXAM_CELL = 0 rows everywhere)
-- ============================================================================

-- 4.1 institution_profiles
ALTER TABLE "institution_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "institution_profiles" FORCE ROW LEVEL SECURITY;

CREATE POLICY institution_profiles_select_policy ON "institution_profiles"
  FOR SELECT USING (
    public.app_caller_active_role() IN ('MAIN_ADMIN'::public."Role",'PRINCIPAL'::public."Role",'AUDITOR'::public."Role",'HOD'::public."Role",'INCHARGE'::public."Role",'FACULTY'::public."Role",'STUDENT'::public."Role")
    AND public.app_caller_has_active_role(public.app_caller_active_role(), NULL, NULL)
  );
CREATE POLICY institution_profiles_insert_policy ON "institution_profiles"
  FOR INSERT WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));
CREATE POLICY institution_profiles_update_policy ON "institution_profiles"
  FOR UPDATE
  USING (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL))
  WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));

-- 4.2 attendance_status_definitions
ALTER TABLE "attendance_status_definitions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_status_definitions" FORCE ROW LEVEL SECURITY;

CREATE POLICY attendance_status_select_policy ON "attendance_status_definitions"
  FOR SELECT USING (
    public.app_caller_active_role() IN ('MAIN_ADMIN'::public."Role",'PRINCIPAL'::public."Role",'AUDITOR'::public."Role",'HOD'::public."Role",'INCHARGE'::public."Role",'FACULTY'::public."Role",'STUDENT'::public."Role")
    AND public.app_caller_has_active_role(public.app_caller_active_role(), NULL, NULL)
  );
CREATE POLICY attendance_status_insert_policy ON "attendance_status_definitions"
  FOR INSERT WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));
CREATE POLICY attendance_status_update_policy ON "attendance_status_definitions"
  FOR UPDATE
  USING (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL))
  WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));

-- 4.3 departments
ALTER TABLE "departments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "departments" FORCE ROW LEVEL SECURITY;

CREATE POLICY departments_select_policy ON "departments"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR id = ANY(public.app_caller_visible_department_ids())
  );
CREATE POLICY departments_insert_policy ON "departments"
  FOR INSERT WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));
CREATE POLICY departments_update_policy ON "departments"
  FOR UPDATE
  USING (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL))
  WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));

-- 4.4 department_hod_pointers
ALTER TABLE "department_hod_pointers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "department_hod_pointers" FORCE ROW LEVEL SECURITY;

CREATE POLICY hod_pointers_select_policy ON "department_hod_pointers"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR department_id = ANY(public.app_caller_visible_department_ids())
  );
CREATE POLICY hod_pointers_insert_policy ON "department_hod_pointers"
  FOR INSERT WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));
CREATE POLICY hod_pointers_update_policy ON "department_hod_pointers"
  FOR UPDATE
  USING (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL))
  WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));

-- 4.5 department_hod_histories
ALTER TABLE "department_hod_histories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "department_hod_histories" FORCE ROW LEVEL SECURITY;

CREATE POLICY hod_histories_select_policy ON "department_hod_histories"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR (
      public.app_caller_active_role() = 'HOD'::public."Role"
      AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    )
  );
CREATE POLICY hod_histories_insert_policy ON "department_hod_histories"
  FOR INSERT WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));

-- 4.6 department_delegates
ALTER TABLE "department_delegates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "department_delegates" FORCE ROW LEVEL SECURITY;

CREATE POLICY delegates_select_policy ON "department_delegates"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR (
      public.app_caller_active_role() = 'HOD'::public."Role"
      AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    )
    OR (
      user_id = public.app_caller_user_id()
      AND public.app_caller_active_role() IN ('FACULTY'::public."Role", 'INCHARGE'::public."Role")
      AND public.app_caller_has_active_role(public.app_caller_active_role(), 'DEPARTMENT'::public."ScopeType", department_id)
    )
  );
CREATE POLICY delegates_insert_policy ON "department_delegates"
  FOR INSERT WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (
      public.app_caller_active_role() = 'HOD'::public."Role"
      AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    )
  );
CREATE POLICY delegates_update_policy ON "department_delegates"
  FOR UPDATE
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (
      public.app_caller_active_role() = 'HOD'::public."Role"
      AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    )
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (
      public.app_caller_active_role() = 'HOD'::public."Role"
      AND public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    )
  );

-- 4.7 programmes
ALTER TABLE "programmes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "programmes" FORCE ROW LEVEL SECURITY;

CREATE POLICY programmes_select_policy ON "programmes"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR department_id = ANY(public.app_caller_visible_department_ids())
  );
CREATE POLICY programmes_insert_policy ON "programmes"
  FOR INSERT WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR public.app_caller_has_delegate_capability(department_id, 'manage_programmes')
  );
CREATE POLICY programmes_update_policy ON "programmes"
  FOR UPDATE
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR public.app_caller_has_delegate_capability(department_id, 'manage_programmes')
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR public.app_caller_has_delegate_capability(department_id, 'manage_programmes')
  );

-- 4.8 academic_years
ALTER TABLE "academic_years" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "academic_years" FORCE ROW LEVEL SECURITY;

CREATE POLICY academic_years_select_policy ON "academic_years"
  FOR SELECT USING (
    public.app_caller_active_role() IN ('MAIN_ADMIN'::public."Role",'PRINCIPAL'::public."Role",'AUDITOR'::public."Role",'HOD'::public."Role",'INCHARGE'::public."Role",'FACULTY'::public."Role",'STUDENT'::public."Role")
    AND public.app_caller_has_active_role(public.app_caller_active_role(), NULL, NULL)
  );
CREATE POLICY academic_years_insert_policy ON "academic_years"
  FOR INSERT WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));
CREATE POLICY academic_years_update_policy ON "academic_years"
  FOR UPDATE
  USING (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL))
  WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));

-- 4.9 semesters
ALTER TABLE "semesters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "semesters" FORCE ROW LEVEL SECURITY;

CREATE POLICY semesters_select_policy ON "semesters"
  FOR SELECT USING (
    public.app_caller_active_role() IN ('MAIN_ADMIN'::public."Role",'PRINCIPAL'::public."Role",'AUDITOR'::public."Role",'HOD'::public."Role",'INCHARGE'::public."Role",'FACULTY'::public."Role",'STUDENT'::public."Role")
    AND public.app_caller_has_active_role(public.app_caller_active_role(), NULL, NULL)
  );
CREATE POLICY semesters_insert_policy ON "semesters"
  FOR INSERT WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));
CREATE POLICY semesters_update_policy ON "semesters"
  FOR UPDATE
  USING (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL))
  WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));

-- 4.10 sections
ALTER TABLE "sections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sections" FORCE ROW LEVEL SECURITY;

CREATE POLICY sections_select_policy ON "sections"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR id = ANY(public.app_caller_section_ids())
    OR public.app_caller_has_delegate_capability(department_id, 'view_structure')
    OR public.app_caller_has_delegate_capability(department_id, 'manage_sections')
    OR public.app_caller_has_delegate_capability(department_id, 'manage_section_incharges')
    OR public.app_caller_has_delegate_capability(department_id, 'manage_subjects_and_offerings')
    OR public.app_caller_has_delegate_capability(department_id, 'manage_allocations')
    OR public.app_caller_has_delegate_capability(department_id, 'manage_student_profile')
    OR public.app_caller_has_delegate_capability(department_id, 'transfer_student')
    OR (
      public.app_caller_active_role() = 'STUDENT'::public."Role"
      AND EXISTS (
        SELECT 1 FROM public.student_enrolments se
        WHERE se.section_id = sections.id
          AND se.student_user_id = public.app_caller_user_id()
          AND se.effective_from <= (pg_catalog.timezone('UTC', pg_catalog.now()))::date
          AND (se.effective_to IS NULL OR se.effective_to > (pg_catalog.timezone('UTC', pg_catalog.now()))::date)
      )
    )
  );
CREATE POLICY sections_insert_policy ON "sections"
  FOR INSERT WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR public.app_caller_has_delegate_capability(department_id, 'manage_sections')
  );
CREATE POLICY sections_update_policy ON "sections"
  FOR UPDATE
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR public.app_caller_has_delegate_capability(department_id, 'manage_sections')
    OR public.app_caller_has_delegate_capability(department_id, 'manage_section_incharges')
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR public.app_caller_has_delegate_capability(department_id, 'manage_sections')
    OR public.app_caller_has_delegate_capability(department_id, 'manage_section_incharges')
  );

-- 4.11 section_subgroup_configs (explicitly parenthesized INCHARGE + active role rule)
ALTER TABLE "section_subgroup_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "section_subgroup_configs" FORCE ROW LEVEL SECURITY;

CREATE POLICY subgroup_configs_select_policy ON "section_subgroup_configs"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_section_department_id(section_id))
    OR section_id = ANY(public.app_caller_section_ids())
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'view_structure')
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_sections')
    OR (
      public.app_caller_active_role() = 'STUDENT'::public."Role"
      AND EXISTS (
        SELECT 1 FROM public.student_enrolments se
        WHERE se.section_id = section_subgroup_configs.section_id
          AND se.student_user_id = public.app_caller_user_id()
          AND se.effective_from <= (pg_catalog.timezone('UTC', pg_catalog.now()))::date
          AND (se.effective_to IS NULL OR se.effective_to > (pg_catalog.timezone('UTC', pg_catalog.now()))::date)
      )
    )
  );
CREATE POLICY subgroup_configs_insert_policy ON "section_subgroup_configs"
  FOR INSERT WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (
      public.app_caller_active_role() = 'HOD'::public."Role"
      AND public.app_section_department_id(section_id) = ANY(public.app_caller_department_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_sections')
    OR EXISTS (
      SELECT 1
      FROM public.sections sec
      WHERE sec.id = section_subgroup_configs.section_id
        AND (
          public.app_caller_has_active_role('INCHARGE'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
          OR public.app_caller_has_active_role('INCHARGE'::public."Role", 'SECTION'::public."ScopeType", sec.id)
        )
        AND (
          sec.primary_incharge_id = public.app_caller_user_id()
          OR sec.co_incharge_id = public.app_caller_user_id()
        )
    )
  );
CREATE POLICY subgroup_configs_update_policy ON "section_subgroup_configs"
  FOR UPDATE
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (
      public.app_caller_active_role() = 'HOD'::public."Role"
      AND public.app_section_department_id(section_id) = ANY(public.app_caller_department_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_sections')
    OR EXISTS (
      SELECT 1
      FROM public.sections sec
      WHERE sec.id = section_subgroup_configs.section_id
        AND (
          public.app_caller_has_active_role('INCHARGE'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
          OR public.app_caller_has_active_role('INCHARGE'::public."Role", 'SECTION'::public."ScopeType", sec.id)
        )
        AND (
          sec.primary_incharge_id = public.app_caller_user_id()
          OR sec.co_incharge_id = public.app_caller_user_id()
        )
    )
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (
      public.app_caller_active_role() = 'HOD'::public."Role"
      AND public.app_section_department_id(section_id) = ANY(public.app_caller_department_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_sections')
    OR EXISTS (
      SELECT 1
      FROM public.sections sec
      WHERE sec.id = section_subgroup_configs.section_id
        AND (
          public.app_caller_has_active_role('INCHARGE'::public."Role", 'DEPARTMENT'::public."ScopeType", sec.department_id)
          OR public.app_caller_has_active_role('INCHARGE'::public."Role", 'SECTION'::public."ScopeType", sec.id)
        )
        AND (
          sec.primary_incharge_id = public.app_caller_user_id()
          OR sec.co_incharge_id = public.app_caller_user_id()
        )
    )
  );

-- 4.12 subjects
ALTER TABLE "subjects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subjects" FORCE ROW LEVEL SECURITY;

CREATE POLICY subjects_select_policy ON "subjects"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR department_id = ANY(public.app_caller_visible_department_ids())
  );
CREATE POLICY subjects_insert_policy ON "subjects"
  FOR INSERT WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR public.app_caller_has_delegate_capability(department_id, 'manage_subjects_and_offerings')
  );
CREATE POLICY subjects_update_policy ON "subjects"
  FOR UPDATE
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR public.app_caller_has_delegate_capability(department_id, 'manage_subjects_and_offerings')
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
    OR public.app_caller_has_delegate_capability(department_id, 'manage_subjects_and_offerings')
  );

-- 4.13 subject_offerings
ALTER TABLE "subject_offerings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "subject_offerings" FORCE ROW LEVEL SECURITY;

CREATE POLICY subject_offerings_select_policy ON "subject_offerings"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_section_department_id(section_id))
    OR section_id = ANY(public.app_caller_section_ids())
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'view_structure')
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_subjects_and_offerings')
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_allocations')
    OR (
      public.app_caller_active_role() = 'STUDENT'::public."Role"
      AND EXISTS (
        SELECT 1 FROM public.student_enrolments se
        WHERE se.section_id = subject_offerings.section_id
          AND se.student_user_id = public.app_caller_user_id()
          AND se.effective_from <= (pg_catalog.timezone('UTC', pg_catalog.now()))::date
          AND (se.effective_to IS NULL OR se.effective_to > (pg_catalog.timezone('UTC', pg_catalog.now()))::date)
      )
    )
  );
CREATE POLICY subject_offerings_insert_policy ON "subject_offerings"
  FOR INSERT WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_section_department_id(section_id))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND section_id = ANY(public.app_caller_section_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_subjects_and_offerings')
  );
CREATE POLICY subject_offerings_update_policy ON "subject_offerings"
  FOR UPDATE
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_section_department_id(section_id))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND section_id = ANY(public.app_caller_section_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_subjects_and_offerings')
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_section_department_id(section_id))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND section_id = ANY(public.app_caller_section_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_subjects_and_offerings')
  );

-- 4.14 faculty_allocations
ALTER TABLE "faculty_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "faculty_allocations" FORCE ROW LEVEL SECURITY;

CREATE POLICY faculty_allocations_select_policy ON "faculty_allocations"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_offering_department_id(subject_offering_id))
    OR (
      public.app_caller_active_role() = 'FACULTY'::public."Role"
      AND faculty_user_id = public.app_caller_user_id()
    )
    OR EXISTS (
      SELECT 1 FROM public.subject_offerings so
      WHERE so.id = faculty_allocations.subject_offering_id
        AND so.section_id = ANY(public.app_caller_section_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_offering_department_id(subject_offering_id), 'view_structure')
    OR public.app_caller_has_delegate_capability(public.app_offering_department_id(subject_offering_id), 'manage_allocations')
  );
CREATE POLICY faculty_allocations_insert_policy ON "faculty_allocations"
  FOR INSERT WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_offering_department_id(subject_offering_id))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND EXISTS (
        SELECT 1 FROM public.subject_offerings so
        WHERE so.id = faculty_allocations.subject_offering_id
          AND so.section_id = ANY(public.app_caller_section_ids())
      )
    )
    OR public.app_caller_has_delegate_capability(public.app_offering_department_id(subject_offering_id), 'manage_allocations')
  );
CREATE POLICY faculty_allocations_update_policy ON "faculty_allocations"
  FOR UPDATE
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_offering_department_id(subject_offering_id))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND EXISTS (
        SELECT 1 FROM public.subject_offerings so
        WHERE so.id = faculty_allocations.subject_offering_id
          AND so.section_id = ANY(public.app_caller_section_ids())
      )
    )
    OR public.app_caller_has_delegate_capability(public.app_offering_department_id(subject_offering_id), 'manage_allocations')
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_offering_department_id(subject_offering_id))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND EXISTS (
        SELECT 1 FROM public.subject_offerings so
        WHERE so.id = faculty_allocations.subject_offering_id
          AND so.section_id = ANY(public.app_caller_section_ids())
      )
    )
    OR public.app_caller_has_delegate_capability(public.app_offering_department_id(subject_offering_id), 'manage_allocations')
  );

-- 4.15 holidays
ALTER TABLE "holidays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "holidays" FORCE ROW LEVEL SECURITY;

CREATE POLICY holidays_select_policy ON "holidays"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR (
      scope_type = 'INSTITUTION'
      AND public.app_caller_active_role() IN ('MAIN_ADMIN'::public."Role",'PRINCIPAL'::public."Role",'AUDITOR'::public."Role",'HOD'::public."Role",'INCHARGE'::public."Role",'FACULTY'::public."Role",'STUDENT'::public."Role")
      AND public.app_caller_has_active_role(public.app_caller_active_role(), NULL, NULL)
    )
    OR (
      scope_type = 'DEPARTMENT'
      AND department_id = ANY(public.app_caller_visible_department_ids())
    )
  );
CREATE POLICY holidays_insert_policy ON "holidays"
  FOR INSERT WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (
      scope_type = 'DEPARTMENT'
      AND (
        public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
        OR public.app_caller_has_delegate_capability(department_id, 'manage_holidays')
      )
    )
  );
CREATE POLICY holidays_update_policy ON "holidays"
  FOR UPDATE
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (
      scope_type = 'DEPARTMENT'
      AND (
        public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
        OR public.app_caller_has_delegate_capability(department_id, 'manage_holidays')
      )
    )
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR (
      scope_type = 'DEPARTMENT'
      AND (
        public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", department_id)
        OR public.app_caller_has_delegate_capability(department_id, 'manage_holidays')
      )
    )
  );

-- 4.16 students (direct INSERT strictly MAIN_ADMIN only; HOD/delegate onboard via #28 RPC)
ALTER TABLE "students" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "students" FORCE ROW LEVEL SECURITY;

CREATE POLICY students_select_policy ON "students"
  FOR SELECT USING (public.app_caller_student_visible(id));
CREATE POLICY students_insert_policy ON "students"
  FOR INSERT WITH CHECK (public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL));
CREATE POLICY students_update_policy ON "students"
  FOR UPDATE
  USING (public.app_caller_student_can_update(id))
  WITH CHECK (public.app_caller_student_can_update(id));

-- 4.17 student_enrolments (HOD/INCHARGE/delegate see current & closed own-dept/own-section; FACULTY current only; STUDENT self only)
ALTER TABLE "student_enrolments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "student_enrolments" FORCE ROW LEVEL SECURITY;

CREATE POLICY enrolments_select_policy ON "student_enrolments"
  FOR SELECT USING (
    public.app_caller_is_institution_reader()
    OR (
      public.app_caller_active_role() = 'STUDENT'::public."Role"
      AND student_user_id = public.app_caller_user_id()
      AND public.app_caller_has_active_role('STUDENT'::public."Role", NULL, NULL)
    )
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_section_department_id(section_id))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND section_id = ANY(public.app_caller_section_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'view_structure')
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_student_profile')
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'transfer_student')
    OR (
      public.app_caller_active_role() = 'FACULTY'::public."Role"
      AND section_id = ANY(public.app_caller_section_ids())
      AND effective_from <= (pg_catalog.timezone('UTC', pg_catalog.now()))::date
      AND (effective_to IS NULL OR effective_to > (pg_catalog.timezone('UTC', pg_catalog.now()))::date)
    )
  );
CREATE POLICY enrolments_insert_policy ON "student_enrolments"
  FOR INSERT WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_section_department_id(section_id))
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_student_profile')
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'transfer_student')
  );
CREATE POLICY enrolments_update_policy ON "student_enrolments"
  FOR UPDATE
  USING (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_section_department_id(section_id))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND section_id = ANY(public.app_caller_section_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_student_profile')
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'transfer_student')
  )
  WITH CHECK (
    public.app_caller_has_active_role('MAIN_ADMIN'::public."Role", 'INSTITUTION'::public."ScopeType", NULL)
    OR public.app_caller_has_active_role('HOD'::public."Role", 'DEPARTMENT'::public."ScopeType", public.app_section_department_id(section_id))
    OR (
      public.app_caller_active_role() = 'INCHARGE'::public."Role"
      AND section_id = ANY(public.app_caller_section_ids())
    )
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'manage_student_profile')
    OR public.app_caller_has_delegate_capability(public.app_section_department_id(section_id), 'transfer_student')
  );

-- 4.18 student_parent_contacts (strictly MAIN_ADMIN, current HOD, current assigned INCHARGE only)
ALTER TABLE "student_parent_contacts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "student_parent_contacts" FORCE ROW LEVEL SECURITY;

CREATE POLICY parent_contacts_select_policy ON "student_parent_contacts"
  FOR SELECT USING (public.app_caller_can_access_student_parent_contact(student_id));
CREATE POLICY parent_contacts_insert_policy ON "student_parent_contacts"
  FOR INSERT WITH CHECK (public.app_caller_can_access_student_parent_contact(student_id));
CREATE POLICY parent_contacts_update_policy ON "student_parent_contacts"
  FOR UPDATE
  USING (public.app_caller_can_access_student_parent_contact(student_id))
  WITH CHECK (public.app_caller_can_access_student_parent_contact(student_id));

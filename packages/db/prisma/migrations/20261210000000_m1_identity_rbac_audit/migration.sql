-- M1 Migration: Accounts, Unified Login Support, Scoped RBAC, Guardian Consent (AT-27), Forced RLS & Append-Only Audit
-- Source: docs/M1_SCHEMA_DESIGN.md, BUILD_PLAN.md s6.2-6.4, SRS s10.2-10.4, Master Build Prompt v2 Part H.1 & Part K

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Restricted NOLOGIN definer role (PROPOSED, NOT YET CONFIRMED; prevents RLS recursion while attendpro_app remains NOBYPASSRLS)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'attendpro_rls_definer') THEN
    CREATE ROLE attendpro_rls_definer NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;
  END IF;
END
$$;

-- Revoke untrusted object creation in search_path and temporary table creation
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM attendpro_rls_definer;
GRANT USAGE ON SCHEMA public TO attendpro_rls_definer;

DO $$
DECLARE
  v_db_name text := pg_catalog.current_database();
BEGIN
  EXECUTE pg_catalog.format('REVOKE TEMP ON DATABASE %I FROM PUBLIC', v_db_name);
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'attendpro_app') THEN
    EXECUTE pg_catalog.format('REVOKE CREATE ON SCHEMA public FROM %I', 'attendpro_app');
    EXECUTE pg_catalog.format('REVOKE TEMP ON DATABASE %I FROM %I', v_db_name, 'attendpro_app');
  END IF;
  EXECUTE pg_catalog.format('REVOKE TEMP ON DATABASE %I FROM %I', v_db_name, 'attendpro_rls_definer');
END
$$;

-- 2. Enums
CREATE TYPE "Role" AS ENUM (
  'MAIN_ADMIN',
  'PRINCIPAL',
  'HOD',
  'INCHARGE',
  'FACULTY',
  'STUDENT',
  'GUARDIAN',
  'AUDITOR',
  'EXAM_CELL'
);

CREATE TYPE "ScopeType" AS ENUM (
  'INSTITUTION',
  'DEPARTMENT',
  'SECTION',
  'SUBJECT_OFFERING',
  'SELF'
);

CREATE TYPE "UserStatus" AS ENUM (
  'INVITED',
  'ACTIVE',
  'LOCKED',
  'SUSPENDED',
  'DEACTIVATED'
);

CREATE TYPE "ConsentStatus" AS ENUM (
  'PENDING',
  'GRANTED',
  'REVOKED'
);

-- 3. Tables (11 M1 tables)
CREATE TABLE "users" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "institutional_id" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "email" TEXT,
  "phone" TEXT,
  "password_hash" TEXT,
  "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
  "mfa_secret_enc" TEXT,
  "status" "UserStatus" NOT NULL DEFAULT 'INVITED',
  "locked_until" TIMESTAMPTZ(6),
  "failed_login_count" INTEGER NOT NULL DEFAULT 0,
  "last_failed_at" TIMESTAMPTZ(6),
  "last_active_role" "Role",
  "revoked_before" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_institutional_id_key" ON "users"("institutional_id");
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "users_email_lower_key" ON "users"(pg_catalog.lower("email")) WHERE "email" IS NOT NULL;
CREATE INDEX "users_status_institutional_id_idx" ON "users"("status", "institutional_id");

CREATE TABLE "role_assignments" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "role" "Role" NOT NULL,
  "scope_type" "ScopeType" NOT NULL,
  "scope_id" UUID,
  "valid_from" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "valid_to" TIMESTAMPTZ(6),
  "reason" TEXT,
  "granted_by_id" UUID,
  "revoked_at" TIMESTAMPTZ(6),
  "revoked_by_id" UUID,
  "revoke_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "role_assignments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "role_assignments_temp_expiry_chk" CHECK (
    "valid_to" IS NULL OR (
      "valid_to" > "valid_from"
      AND "valid_to" <= "valid_from" + INTERVAL '180 days'
      AND "reason" IS NOT NULL
      AND pg_catalog.btrim("reason") <> ''
    )
  ),
  CONSTRAINT "role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "role_assignments_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "role_assignments_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "role_assignments_user_id_revoked_at_valid_from_valid_to_idx"
  ON "role_assignments"("user_id", "revoked_at", "valid_from", "valid_to");
CREATE INDEX "role_assignments_scope_type_scope_id_idx"
  ON "role_assignments"("scope_type", "scope_id");
CREATE UNIQUE INDEX "uq_active_role_assignment"
  ON "role_assignments"("user_id", "role", "scope_type", COALESCE("scope_id", '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE "revoked_at" IS NULL;

CREATE TABLE "auth_sessions" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "active_role" "Role" NOT NULL,
  "client_summary" TEXT NOT NULL,
  "mfa_verified_at" TIMESTAMPTZ(6),
  "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),
  "idle_expires_at" TIMESTAMPTZ(6) NOT NULL,
  "absolute_expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "revoke_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "auth_sessions_token_hash_key" ON "auth_sessions"("token_hash");
CREATE INDEX "auth_sessions_user_id_revoked_at_idle_expires_at_idx"
  ON "auth_sessions"("user_id", "revoked_at", "idle_expires_at");

CREATE TABLE "activation_tokens" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "issued_by_id" UUID,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "invalidated_at" TIMESTAMPTZ(6),
  "invalidation_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "activation_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "activation_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "activation_tokens_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "activation_tokens_token_hash_key" ON "activation_tokens"("token_hash");
CREATE INDEX "activation_tokens_user_id_used_at_invalidated_at_idx"
  ON "activation_tokens"("user_id", "used_at", "invalidated_at");

CREATE TABLE "password_reset_tokens" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "invalidated_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");
CREATE INDEX "password_reset_tokens_user_id_expires_at_idx" ON "password_reset_tokens"("user_id", "expires_at");

CREATE TABLE "otp_challenges" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "code_hash" TEXT NOT NULL,
  "channel" TEXT NOT NULL DEFAULT 'EMAIL_MAILPIT',
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "consumed_at" TIMESTAMPTZ(6),
  "invalidated_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "otp_challenges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "otp_challenges_user_id_consumed_at_expires_at_idx"
  ON "otp_challenges"("user_id", "consumed_at", "expires_at");

CREATE TABLE "mfa_recovery_codes" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "batch_id" UUID NOT NULL,
  "code_hash" TEXT NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "mfa_recovery_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "mfa_recovery_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "mfa_recovery_codes_user_id_code_hash_key" ON "mfa_recovery_codes"("user_id", "code_hash");
CREATE INDEX "mfa_recovery_codes_user_id_batch_id_used_at_revoked_at_idx"
  ON "mfa_recovery_codes"("user_id", "batch_id", "used_at", "revoked_at");

CREATE TABLE "guardian_student_links" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "guardian_user_id" UUID NOT NULL,
  "student_user_id" UUID NOT NULL,
  "relationship" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "guardian_student_links_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "guardian_student_links_guardian_user_id_fkey" FOREIGN KEY ("guardian_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "guardian_student_links_student_user_id_fkey" FOREIGN KEY ("student_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "guardian_student_links_guardian_user_id_student_user_id_key"
  ON "guardian_student_links"("guardian_user_id", "student_user_id");
CREATE INDEX "guardian_student_links_student_user_id_idx"
  ON "guardian_student_links"("student_user_id");

CREATE TABLE "guardian_consents" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "link_id" UUID NOT NULL,
  "guardian_user_id" UUID NOT NULL,
  "student_user_id" UUID NOT NULL,
  "notice_version" TEXT NOT NULL,
  "consent_status" "ConsentStatus" NOT NULL DEFAULT 'PENDING',
  "granted_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "guardian_consents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "guardian_consents_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "guardian_student_links"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "guardian_consents_guardian_user_id_fkey" FOREIGN KEY ("guardian_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "guardian_consents_student_user_id_fkey" FOREIGN KEY ("student_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "guardian_consents_guardian_user_id_consent_status_revoked_at_idx"
  ON "guardian_consents"("guardian_user_id", "consent_status", "revoked_at");
CREATE UNIQUE INDEX "uq_active_guardian_consent"
  ON "guardian_consents"("guardian_user_id", "student_user_id")
  WHERE "revoked_at" IS NULL;

CREATE TABLE "audit_events" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "actor_id" UUID,
  "actor_role" "Role",
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "scope_department_id" UUID,
  "action" TEXT NOT NULL,
  "old_json" JSONB,
  "new_json" JSONB,
  "reason" TEXT,
  "correlation_id" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "audit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "audit_events_entity_type_entity_id_idx" ON "audit_events"("entity_type", "entity_id");
CREATE INDEX "audit_events_actor_id_created_at_idx" ON "audit_events"("actor_id", "created_at");
CREATE INDEX "audit_events_scope_department_id_created_at_idx" ON "audit_events"("scope_department_id", "created_at");
CREATE INDEX "audit_events_action_created_at_idx" ON "audit_events"("action", "created_at");

-- Append-only trigger blocking UPDATE/DELETE on audit_events
CREATE OR REPLACE FUNCTION public.prevent_audit_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only; UPDATE and DELETE are prohibited';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_audit_event_mutation() FROM PUBLIC;

CREATE TRIGGER audit_events_immutable_tg
  BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_event_mutation();

CREATE TABLE "admin_bootstrap_challenges" (
  "id" UUID NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "failed_attempts" INTEGER NOT NULL DEFAULT 0,
  "consumed_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT pg_catalog.now(),

  CONSTRAINT "admin_bootstrap_challenges_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "admin_bootstrap_challenges_token_hash_key" ON "admin_bootstrap_challenges"("token_hash");
CREATE INDEX "admin_bootstrap_challenges_consumed_at_expires_at_idx"
  ON "admin_bootstrap_challenges"("consumed_at", "expires_at");
CREATE UNIQUE INDEX "uq_single_active_bootstrap_challenge"
  ON "admin_bootstrap_challenges" ((1))
  WHERE "consumed_at" IS NULL;

-- 4. Minimal privileges on tables for attendpro_rls_definer (no blanket schema privileges, no INSERT/DELETE on bootstrap challenge, no UPDATE/DELETE on audit)
GRANT SELECT, INSERT, UPDATE (password_hash, mfa_enabled, mfa_secret_enc, status, locked_until, failed_login_count, last_failed_at, last_active_role, updated_at)
  ON "users" TO attendpro_rls_definer;
GRANT SELECT, INSERT ON "role_assignments" TO attendpro_rls_definer;
GRANT SELECT, UPDATE (last_seen_at, idle_expires_at, mfa_verified_at) ON "auth_sessions" TO attendpro_rls_definer;
GRANT SELECT ON "activation_tokens" TO attendpro_rls_definer;
GRANT SELECT ON "password_reset_tokens" TO attendpro_rls_definer;
GRANT SELECT, INSERT, UPDATE (used_at) ON "mfa_recovery_codes" TO attendpro_rls_definer;
GRANT SELECT, INSERT ON "audit_events" TO attendpro_rls_definer;
GRANT SELECT, UPDATE (consumed_at, failed_attempts) ON "admin_bootstrap_challenges" TO attendpro_rls_definer;

-- Lock down admin_bootstrap_challenges and audit_events mutations from attendpro_app & PUBLIC
REVOKE ALL ON "admin_bootstrap_challenges" FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_events" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'attendpro_app') THEN
    REVOKE ALL ON "admin_bootstrap_challenges" FROM attendpro_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON "audit_events" FROM attendpro_app;
  END IF;
END
$$;

-- 5. SECURITY DEFINER Inventory (15 functions owned by attendpro_rls_definer)

-- 5.1 app_caller_user_id()
CREATE OR REPLACE FUNCTION public.app_caller_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE
    WHEN pg_catalog.current_setting('app.user_id', true) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN pg_catalog.current_setting('app.user_id', true)::uuid
    ELSE NULL
  END;
$$;
ALTER FUNCTION public.app_caller_user_id() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_user_id() FROM PUBLIC;

-- 5.2 app_caller_active_role()
CREATE OR REPLACE FUNCTION public.app_caller_active_role()
RETURNS "Role"
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT CASE pg_catalog.current_setting('app.active_role', true)
    WHEN 'MAIN_ADMIN' THEN 'MAIN_ADMIN'::public."Role"
    WHEN 'PRINCIPAL' THEN 'PRINCIPAL'::public."Role"
    WHEN 'HOD' THEN 'HOD'::public."Role"
    WHEN 'INCHARGE' THEN 'INCHARGE'::public."Role"
    WHEN 'FACULTY' THEN 'FACULTY'::public."Role"
    WHEN 'STUDENT' THEN 'STUDENT'::public."Role"
    WHEN 'GUARDIAN' THEN 'GUARDIAN'::public."Role"
    WHEN 'AUDITOR' THEN 'AUDITOR'::public."Role"
    WHEN 'EXAM_CELL' THEN 'EXAM_CELL'::public."Role"
    ELSE NULL
  END;
$$;
ALTER FUNCTION public.app_caller_active_role() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_active_role() FROM PUBLIC;

-- 5.3 app_caller_is_institution_reader()
CREATE OR REPLACE FUNCTION public.app_caller_is_institution_reader()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    public.app_caller_user_id() IS NOT NULL
    AND public.app_caller_active_role() IN ('MAIN_ADMIN', 'PRINCIPAL', 'AUDITOR')
    AND EXISTS (
      SELECT 1
      FROM public.role_assignments ra
      JOIN public.users u ON u.id = ra.user_id
      WHERE ra.user_id = public.app_caller_user_id()
        AND ra.role = public.app_caller_active_role()
        AND ra.scope_type = 'INSTITUTION'
        AND ra.revoked_at IS NULL
        AND ra.valid_from <= pg_catalog.now()
        AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
        AND u.status = 'ACTIVE'
    );
$$;
ALTER FUNCTION public.app_caller_is_institution_reader() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_is_institution_reader() FROM PUBLIC;

-- 5.4 app_caller_department_ids()
CREATE OR REPLACE FUNCTION public.app_caller_department_ids()
RETURNS UUID[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT DISTINCT ra.scope_id
      FROM public.role_assignments ra
      WHERE ra.user_id = public.app_caller_user_id()
        AND ra.role = public.app_caller_active_role()
        AND ra.scope_type = 'DEPARTMENT'
        AND ra.scope_id IS NOT NULL
        AND ra.revoked_at IS NULL
        AND ra.valid_from <= pg_catalog.now()
        AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
    ),
    ARRAY[]::uuid[]
  );
$$;
ALTER FUNCTION public.app_caller_department_ids() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_department_ids() FROM PUBLIC;

-- 5.5 app_caller_can_read_user(target_user_id uuid)
CREATE OR REPLACE FUNCTION public.app_caller_can_read_user(p_target_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    p_target_user_id = public.app_caller_user_id()
    OR public.app_caller_is_institution_reader()
    OR (
      public.app_caller_active_role() = 'HOD'
      AND EXISTS (
        SELECT 1
        FROM public.role_assignments ra
        WHERE ra.user_id = p_target_user_id
          AND ra.scope_type = 'DEPARTMENT'
          AND ra.scope_id = ANY(public.app_caller_department_ids())
          AND ra.revoked_at IS NULL
      )
    );
$$;
ALTER FUNCTION public.app_caller_can_read_user(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_caller_can_read_user(UUID) FROM PUBLIC;

-- 5.6 app_user_has_no_assignments(target_user_id uuid): evaluates strictly for transient uncommitted INSERT ... RETURNING by HOD
CREATE OR REPLACE FUNCTION public.app_user_has_no_assignments(p_target_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.role_assignments ra WHERE ra.user_id = p_target_user_id
  );
$$;
ALTER FUNCTION public.app_user_has_no_assignments(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.app_user_has_no_assignments(UUID) FROM PUBLIC;

-- 5.7 auth_main_admin_exists()
CREATE OR REPLACE FUNCTION public.auth_main_admin_exists()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.role_assignments ra
    JOIN public.users u ON u.id = ra.user_id
    WHERE ra.role = 'MAIN_ADMIN'
      AND ra.scope_type = 'INSTITUTION'
      AND ra.revoked_at IS NULL
      AND u.status <> 'DEACTIVATED'
  );
$$;
ALTER FUNCTION public.auth_main_admin_exists() OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.auth_main_admin_exists() FROM PUBLIC;

-- 5.8 auth_create_initial_main_admin(...) — NON-ROLLING-BACK structured return on rejection
CREATE OR REPLACE FUNCTION public.auth_create_initial_main_admin(
  p_bootstrap_token_hash TEXT,
  p_institutional_id TEXT,
  p_full_name TEXT,
  p_email TEXT,
  p_phone TEXT,
  p_password_hash TEXT,
  p_mfa_secret_enc TEXT,
  p_recovery_code_hashes TEXT[]
)
RETURNS TABLE (
  ok BOOLEAN,
  status_code TEXT,
  user_id UUID,
  attempts_remaining INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_challenge public.admin_bootstrap_challenges%ROWTYPE;
  v_new_user_id UUID;
  v_batch_id UUID;
  v_hash TEXT;
  v_new_attempts INTEGER;
  v_correlation_id TEXT := pg_catalog.gen_random_uuid()::text;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(918273645);

  IF EXISTS (
    SELECT 1
    FROM public.role_assignments ra
    JOIN public.users u ON u.id = ra.user_id
    WHERE ra.role = 'MAIN_ADMIN'
      AND ra.scope_type = 'INSTITUTION'
      AND ra.revoked_at IS NULL
      AND u.status <> 'DEACTIVATED'
  ) THEN
    INSERT INTO public.audit_events (
      actor_id, actor_role, entity_type, entity_id, action, new_json, reason, correlation_id
    ) VALUES (
      NULL,
      NULL,
      'AdminBootstrapChallenge',
      'singleton',
      'admin.bootstrap_rejected',
      pg_catalog.jsonb_build_object('statusCode', 'ALREADY_BOOTSTRAPPED'),
      'MAIN_ADMIN already exists',
      v_correlation_id
    );
    RETURN QUERY SELECT false, 'ALREADY_BOOTSTRAPPED'::text, NULL::uuid, 0;
    RETURN;
  END IF;

  SELECT * INTO v_challenge
  FROM public.admin_bootstrap_challenges
  WHERE consumed_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.audit_events (
      actor_id, actor_role, entity_type, entity_id, action, new_json, reason, correlation_id
    ) VALUES (
      NULL,
      NULL,
      'AdminBootstrapChallenge',
      'none',
      'admin.bootstrap_rejected',
      pg_catalog.jsonb_build_object('statusCode', 'NO_ACTIVE_CHALLENGE'),
      'No active bootstrap challenge present',
      v_correlation_id
    );
    RETURN QUERY SELECT false, 'NO_ACTIVE_CHALLENGE'::text, NULL::uuid, 0;
    RETURN;
  END IF;

  IF v_challenge.expires_at <= pg_catalog.now() THEN
    UPDATE public.admin_bootstrap_challenges
    SET consumed_at = pg_catalog.now()
    WHERE id = v_challenge.id;

    INSERT INTO public.audit_events (
      actor_id, actor_role, entity_type, entity_id, action, new_json, reason, correlation_id
    ) VALUES (
      NULL,
      NULL,
      'AdminBootstrapChallenge',
      v_challenge.id::text,
      'admin.bootstrap_rejected',
      pg_catalog.jsonb_build_object('statusCode', 'CHALLENGE_EXPIRED'),
      'Bootstrap challenge expired',
      v_correlation_id
    );
    RETURN QUERY SELECT false, 'CHALLENGE_EXPIRED'::text, NULL::uuid, 0;
    RETURN;
  END IF;

  IF v_challenge.failed_attempts >= 5 THEN
    UPDATE public.admin_bootstrap_challenges
    SET consumed_at = pg_catalog.now()
    WHERE id = v_challenge.id;

    INSERT INTO public.audit_events (
      actor_id, actor_role, entity_type, entity_id, action, new_json, reason, correlation_id
    ) VALUES (
      NULL,
      NULL,
      'AdminBootstrapChallenge',
      v_challenge.id::text,
      'admin.bootstrap_rejected',
      pg_catalog.jsonb_build_object('statusCode', 'CHALLENGE_LOCKED', 'failedAttempts', v_challenge.failed_attempts),
      'Bootstrap challenge locked due to repeated invalid tokens',
      v_correlation_id
    );
    RETURN QUERY SELECT false, 'CHALLENGE_LOCKED'::text, NULL::uuid, 0;
    RETURN;
  END IF;

  IF p_bootstrap_token_hash IS NULL OR v_challenge.token_hash IS DISTINCT FROM p_bootstrap_token_hash THEN
    v_new_attempts := v_challenge.failed_attempts + 1;
    UPDATE public.admin_bootstrap_challenges
    SET failed_attempts = v_new_attempts,
        consumed_at = CASE WHEN v_new_attempts >= 5 THEN pg_catalog.now() ELSE NULL END
    WHERE id = v_challenge.id;

    INSERT INTO public.audit_events (
      actor_id, actor_role, entity_type, entity_id, action, new_json, reason, correlation_id
    ) VALUES (
      NULL,
      NULL,
      'AdminBootstrapChallenge',
      v_challenge.id::text,
      'admin.bootstrap_rejected',
      pg_catalog.jsonb_build_object(
        'statusCode', CASE WHEN v_new_attempts >= 5 THEN 'CHALLENGE_LOCKED' ELSE 'INVALID_TOKEN' END,
        'failedAttempts', v_new_attempts
      ),
      'Invalid bootstrap authorization token',
      v_correlation_id
    );

    RETURN QUERY SELECT
      false,
      CASE WHEN v_new_attempts >= 5 THEN 'CHALLENGE_LOCKED'::text ELSE 'INVALID_TOKEN'::text END,
      NULL::uuid,
      GREATEST(0, 5 - v_new_attempts);
    RETURN;
  END IF;

  IF p_institutional_id IS NULL OR pg_catalog.btrim(p_institutional_id) = ''
     OR p_full_name IS NULL OR pg_catalog.btrim(p_full_name) = ''
     OR p_password_hash IS NULL OR pg_catalog.btrim(p_password_hash) = ''
     OR p_mfa_secret_enc IS NULL OR pg_catalog.btrim(p_mfa_secret_enc) = '' THEN
    RETURN QUERY SELECT false, 'INVALID_ADMIN_INPUT'::text, NULL::uuid, GREATEST(0, 5 - v_challenge.failed_attempts);
    RETURN;
  END IF;

  UPDATE public.admin_bootstrap_challenges
  SET consumed_at = pg_catalog.now()
  WHERE id = v_challenge.id;

  INSERT INTO public.users (
    institutional_id,
    full_name,
    email,
    phone,
    password_hash,
    mfa_enabled,
    mfa_secret_enc,
    status,
    last_active_role
  ) VALUES (
    pg_catalog.btrim(p_institutional_id),
    pg_catalog.btrim(p_full_name),
    NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_email, ''))), ''),
    NULLIF(pg_catalog.btrim(COALESCE(p_phone, '')), ''),
    p_password_hash,
    true,
    p_mfa_secret_enc,
    'ACTIVE',
    'MAIN_ADMIN'
  )
  RETURNING id INTO v_new_user_id;

  INSERT INTO public.role_assignments (
    user_id, role, scope_type, scope_id, reason, granted_by_id
  ) VALUES (
    v_new_user_id, 'MAIN_ADMIN', 'INSTITUTION', NULL, 'Initial Main Admin bootstrap', v_new_user_id
  );

  IF p_recovery_code_hashes IS NOT NULL AND pg_catalog.array_length(p_recovery_code_hashes, 1) > 0 THEN
    v_batch_id := pg_catalog.gen_random_uuid();
    FOREACH v_hash IN ARRAY p_recovery_code_hashes
    LOOP
      INSERT INTO public.mfa_recovery_codes (user_id, batch_id, code_hash)
      VALUES (v_new_user_id, v_batch_id, v_hash);
    END LOOP;
  END IF;

  INSERT INTO public.audit_events (
    actor_id, actor_role, entity_type, entity_id, action, new_json, reason, correlation_id
  ) VALUES (
    v_new_user_id,
    'MAIN_ADMIN',
    'User',
    v_new_user_id::text,
    'admin.bootstrapped',
    pg_catalog.jsonb_build_object('institutionalId', pg_catalog.btrim(p_institutional_id)),
    'One-time admin bootstrap completed',
    v_correlation_id
  );

  RETURN QUERY SELECT true, 'BOOTSTRAPPED'::text, v_new_user_id, 0;
END;
$$;
ALTER FUNCTION public.auth_create_initial_main_admin(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[]) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.auth_create_initial_main_admin(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[]) FROM PUBLIC;

-- 5.9 auth_lookup_login_identity(p_identifier text)
CREATE OR REPLACE FUNCTION public.auth_lookup_login_identity(p_identifier TEXT)
RETURNS TABLE (
  user_id UUID,
  institutional_id TEXT,
  full_name TEXT,
  email TEXT,
  phone TEXT,
  password_hash TEXT,
  mfa_enabled BOOLEAN,
  mfa_secret_enc TEXT,
  status "UserStatus",
  locked_until TIMESTAMPTZ(6),
  failed_login_count INTEGER,
  last_active_role "Role",
  revoked_before TIMESTAMPTZ(6)
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    u.id,
    u.institutional_id,
    u.full_name,
    u.email,
    u.phone,
    u.password_hash,
    u.mfa_enabled,
    u.mfa_secret_enc,
    u.status,
    u.locked_until,
    u.failed_login_count,
    u.last_active_role,
    u.revoked_before
  FROM public.users u
  WHERE pg_catalog.lower(u.institutional_id) = pg_catalog.lower(pg_catalog.btrim(p_identifier))
     OR (u.email IS NOT NULL AND pg_catalog.lower(u.email) = pg_catalog.lower(pg_catalog.btrim(p_identifier)))
  LIMIT 1;
$$;
ALTER FUNCTION public.auth_lookup_login_identity(TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.auth_lookup_login_identity(TEXT) FROM PUBLIC;

-- 5.10 auth_list_active_roles_for_user(p_user_id uuid)
CREATE OR REPLACE FUNCTION public.auth_list_active_roles_for_user(p_user_id UUID)
RETURNS TABLE (
  role "Role",
  scope_type "ScopeType",
  scope_id UUID
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT ra.role, ra.scope_type, ra.scope_id
  FROM public.role_assignments ra
  WHERE ra.user_id = p_user_id
    AND ra.revoked_at IS NULL
    AND ra.valid_from <= pg_catalog.now()
    AND (ra.valid_to IS NULL OR ra.valid_to > pg_catalog.now())
  ORDER BY ra.created_at ASC;
$$;
ALTER FUNCTION public.auth_list_active_roles_for_user(UUID) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.auth_list_active_roles_for_user(UUID) FROM PUBLIC;

-- 5.11 auth_record_login_failure(p_user_id uuid, p_lockout_minutes int, p_max_attempts int)
CREATE OR REPLACE FUNCTION public.auth_record_login_failure(
  p_user_id UUID,
  p_lockout_minutes INTEGER DEFAULT 15,
  p_max_attempts INTEGER DEFAULT 5
)
RETURNS TABLE (
  failed_count INTEGER,
  locked_until TIMESTAMPTZ(6),
  locked_now BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_now TIMESTAMPTZ(6) := pg_catalog.now();
  v_next_count INTEGER;
  v_next_lock TIMESTAMPTZ(6);
  v_locked_now BOOLEAN := false;
BEGIN
  SELECT * INTO v_user
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_user.last_failed_at IS NULL OR v_user.last_failed_at < v_now - pg_catalog.make_interval(mins => p_lockout_minutes) THEN
    v_next_count := 1;
  ELSE
    v_next_count := v_user.failed_login_count + 1;
  END IF;

  IF v_next_count >= p_max_attempts THEN
    v_next_lock := v_now + pg_catalog.make_interval(mins => p_lockout_minutes);
    v_locked_now := true;
    UPDATE public.users
    SET failed_login_count = v_next_count,
        last_failed_at = v_now,
        locked_until = v_next_lock,
        status = CASE WHEN status = 'ACTIVE' THEN 'LOCKED'::public."UserStatus" ELSE status END,
        updated_at = v_now
    WHERE id = p_user_id;
  ELSE
    v_next_lock := v_user.locked_until;
    UPDATE public.users
    SET failed_login_count = v_next_count,
        last_failed_at = v_now,
        updated_at = v_now
    WHERE id = p_user_id;
  END IF;

  RETURN QUERY SELECT v_next_count, v_next_lock, v_locked_now;
END;
$$;
ALTER FUNCTION public.auth_record_login_failure(UUID, INTEGER, INTEGER) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.auth_record_login_failure(UUID, INTEGER, INTEGER) FROM PUBLIC;

-- 5.12 auth_resolve_session_by_token_hash(p_token_hash text)
CREATE OR REPLACE FUNCTION public.auth_resolve_session_by_token_hash(p_token_hash TEXT)
RETURNS TABLE (
  session_id UUID,
  user_id UUID,
  active_role "Role",
  client_summary TEXT,
  mfa_verified_at TIMESTAMPTZ(6),
  last_seen_at TIMESTAMPTZ(6),
  idle_expires_at TIMESTAMPTZ(6),
  absolute_expires_at TIMESTAMPTZ(6),
  revoked_at TIMESTAMPTZ(6),
  user_status "UserStatus",
  user_mfa_enabled BOOLEAN,
  user_revoked_before TIMESTAMPTZ(6),
  institutional_id TEXT,
  full_name TEXT,
  email TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    s.id,
    s.user_id,
    s.active_role,
    s.client_summary,
    s.mfa_verified_at,
    s.last_seen_at,
    s.idle_expires_at,
    s.absolute_expires_at,
    s.revoked_at,
    u.status,
    u.mfa_enabled,
    u.revoked_before,
    u.institutional_id,
    u.full_name,
    u.email
  FROM public.auth_sessions s
  JOIN public.users u ON u.id = s.user_id
  WHERE s.token_hash = p_token_hash
  LIMIT 1;
$$;
ALTER FUNCTION public.auth_resolve_session_by_token_hash(TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.auth_resolve_session_by_token_hash(TEXT) FROM PUBLIC;

-- 5.13 auth_resolve_activation_token(p_token_hash text)
CREATE OR REPLACE FUNCTION public.auth_resolve_activation_token(p_token_hash TEXT)
RETURNS TABLE (
  token_id UUID,
  user_id UUID,
  expires_at TIMESTAMPTZ(6),
  used_at TIMESTAMPTZ(6),
  invalidated_at TIMESTAMPTZ(6),
  invalidation_reason TEXT,
  user_status "UserStatus",
  institutional_id TEXT,
  full_name TEXT,
  email TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    t.id,
    t.user_id,
    t.expires_at,
    t.used_at,
    t.invalidated_at,
    t.invalidation_reason,
    u.status,
    u.institutional_id,
    u.full_name,
    u.email
  FROM public.activation_tokens t
  JOIN public.users u ON u.id = t.user_id
  WHERE t.token_hash = p_token_hash
  LIMIT 1;
$$;
ALTER FUNCTION public.auth_resolve_activation_token(TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.auth_resolve_activation_token(TEXT) FROM PUBLIC;

-- 5.14 auth_resolve_reset_token(p_token_hash text)
CREATE OR REPLACE FUNCTION public.auth_resolve_reset_token(p_token_hash TEXT)
RETURNS TABLE (
  token_id UUID,
  user_id UUID,
  expires_at TIMESTAMPTZ(6),
  used_at TIMESTAMPTZ(6),
  invalidated_at TIMESTAMPTZ(6),
  user_status "UserStatus",
  institutional_id TEXT,
  email TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    t.id,
    t.user_id,
    t.expires_at,
    t.used_at,
    t.invalidated_at,
    u.status,
    u.institutional_id,
    u.email
  FROM public.password_reset_tokens t
  JOIN public.users u ON u.id = t.user_id
  WHERE t.token_hash = p_token_hash
  LIMIT 1;
$$;
ALTER FUNCTION public.auth_resolve_reset_token(TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.auth_resolve_reset_token(TEXT) FROM PUBLIC;

-- 5.15 auth_consume_recovery_code(p_user_id uuid, p_code_hash text)
CREATE OR REPLACE FUNCTION public.auth_consume_recovery_code(p_user_id UUID, p_code_hash TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_updated INTEGER := 0;
BEGIN
  UPDATE public.mfa_recovery_codes
  SET used_at = pg_catalog.now()
  WHERE user_id = p_user_id
    AND code_hash = p_code_hash
    AND used_at IS NULL
    AND revoked_at IS NULL;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$$;
ALTER FUNCTION public.auth_consume_recovery_code(UUID, TEXT) OWNER TO attendpro_rls_definer;
REVOKE ALL ON FUNCTION public.auth_consume_recovery_code(UUID, TEXT) FROM PUBLIC;

-- Grant EXECUTE on all 15 SECURITY DEFINER functions strictly to attendpro_app
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'attendpro_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_caller_user_id() TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_active_role() TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_is_institution_reader() TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_department_ids() TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_caller_can_read_user(UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.app_user_has_no_assignments(UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.auth_main_admin_exists() TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.auth_create_initial_main_admin(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT[]) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.auth_lookup_login_identity(TEXT) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.auth_list_active_roles_for_user(UUID) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.auth_record_login_failure(UUID, INTEGER, INTEGER) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.auth_resolve_session_by_token_hash(TEXT) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.auth_resolve_activation_token(TEXT) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.auth_resolve_reset_token(TEXT) TO attendpro_app;
    GRANT EXECUTE ON FUNCTION public.auth_consume_recovery_code(UUID, TEXT) TO attendpro_app;
  END IF;
END
$$;

-- 6. ENABLE + FORCE ROW LEVEL SECURITY on all M1 tables
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;

CREATE POLICY users_select_policy ON "users"
  FOR SELECT
  USING (
    public.app_caller_can_read_user(id)
    OR (
      status = 'INVITED'
      AND public.app_caller_active_role() = 'HOD'
      AND pg_catalog.cardinality(public.app_caller_department_ids()) > 0
      AND public.app_user_has_no_assignments(id)
    )
  );

CREATE POLICY users_insert_policy ON "users"
  FOR INSERT
  WITH CHECK (
    public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND pg_catalog.cardinality(public.app_caller_department_ids()) > 0
    )
  );

CREATE POLICY users_update_policy ON "users"
  FOR UPDATE
  USING (
    id = public.app_caller_user_id()
    OR public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND public.app_caller_can_read_user(id)
    )
  )
  WITH CHECK (
    id = public.app_caller_user_id()
    OR public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND public.app_caller_can_read_user(id)
    )
  );

ALTER TABLE "role_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_assignments" FORCE ROW LEVEL SECURITY;

CREATE POLICY role_assignments_select_policy ON "role_assignments"
  FOR SELECT
  USING (
    public.app_caller_is_institution_reader()
    OR user_id = public.app_caller_user_id()
    OR (
      scope_type IN ('DEPARTMENT', 'SECTION', 'SUBJECT_OFFERING')
      AND scope_id = ANY(public.app_caller_department_ids())
    )
  );

CREATE POLICY role_assignments_insert_policy ON "role_assignments"
  FOR INSERT
  WITH CHECK (
    public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND scope_type = 'DEPARTMENT'
      AND scope_id = ANY(public.app_caller_department_ids())
      AND role IN ('INCHARGE', 'FACULTY')
    )
  );

CREATE POLICY role_assignments_update_policy ON "role_assignments"
  FOR UPDATE
  USING (
    public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND scope_type = 'DEPARTMENT'
      AND scope_id = ANY(public.app_caller_department_ids())
      AND role IN ('INCHARGE', 'FACULTY')
    )
  )
  WITH CHECK (
    public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND scope_type = 'DEPARTMENT'
      AND scope_id = ANY(public.app_caller_department_ids())
      AND role IN ('INCHARGE', 'FACULTY')
    )
  );

ALTER TABLE "auth_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "auth_sessions" FORCE ROW LEVEL SECURITY;

CREATE POLICY auth_sessions_select_policy ON "auth_sessions"
  FOR SELECT
  USING (
    user_id = public.app_caller_user_id()
    OR public.app_caller_active_role() IN ('MAIN_ADMIN', 'AUDITOR')
  );

CREATE POLICY auth_sessions_insert_policy ON "auth_sessions"
  FOR INSERT
  WITH CHECK (user_id = public.app_caller_user_id());

CREATE POLICY auth_sessions_update_policy ON "auth_sessions"
  FOR UPDATE
  USING (
    user_id = public.app_caller_user_id()
    OR public.app_caller_active_role() = 'MAIN_ADMIN'
  )
  WITH CHECK (
    user_id = public.app_caller_user_id()
    OR public.app_caller_active_role() = 'MAIN_ADMIN'
  );

ALTER TABLE "activation_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "activation_tokens" FORCE ROW LEVEL SECURITY;

CREATE POLICY activation_tokens_select_policy ON "activation_tokens"
  FOR SELECT
  USING (
    user_id = public.app_caller_user_id()
    OR public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND public.app_caller_can_read_user(user_id)
    )
  );

CREATE POLICY activation_tokens_insert_policy ON "activation_tokens"
  FOR INSERT
  WITH CHECK (
    public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND public.app_caller_can_read_user(user_id)
    )
  );

CREATE POLICY activation_tokens_update_policy ON "activation_tokens"
  FOR UPDATE
  USING (
    user_id = public.app_caller_user_id()
    OR public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND public.app_caller_can_read_user(user_id)
    )
  )
  WITH CHECK (
    user_id = public.app_caller_user_id()
    OR public.app_caller_active_role() = 'MAIN_ADMIN'
    OR (
      public.app_caller_active_role() = 'HOD'
      AND public.app_caller_can_read_user(user_id)
    )
  );

ALTER TABLE "password_reset_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "password_reset_tokens" FORCE ROW LEVEL SECURITY;

CREATE POLICY password_reset_tokens_select_policy ON "password_reset_tokens"
  FOR SELECT USING (user_id = public.app_caller_user_id());
CREATE POLICY password_reset_tokens_insert_policy ON "password_reset_tokens"
  FOR INSERT WITH CHECK (user_id = public.app_caller_user_id());
CREATE POLICY password_reset_tokens_update_policy ON "password_reset_tokens"
  FOR UPDATE USING (user_id = public.app_caller_user_id()) WITH CHECK (user_id = public.app_caller_user_id());

ALTER TABLE "otp_challenges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "otp_challenges" FORCE ROW LEVEL SECURITY;

CREATE POLICY otp_challenges_select_policy ON "otp_challenges"
  FOR SELECT USING (user_id = public.app_caller_user_id());
CREATE POLICY otp_challenges_insert_policy ON "otp_challenges"
  FOR INSERT WITH CHECK (user_id = public.app_caller_user_id());
CREATE POLICY otp_challenges_update_policy ON "otp_challenges"
  FOR UPDATE USING (user_id = public.app_caller_user_id()) WITH CHECK (user_id = public.app_caller_user_id());

ALTER TABLE "mfa_recovery_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "mfa_recovery_codes" FORCE ROW LEVEL SECURITY;

CREATE POLICY mfa_recovery_codes_select_policy ON "mfa_recovery_codes"
  FOR SELECT USING (user_id = public.app_caller_user_id());
CREATE POLICY mfa_recovery_codes_insert_policy ON "mfa_recovery_codes"
  FOR INSERT WITH CHECK (user_id = public.app_caller_user_id());
CREATE POLICY mfa_recovery_codes_update_policy ON "mfa_recovery_codes"
  FOR UPDATE USING (user_id = public.app_caller_user_id()) WITH CHECK (user_id = public.app_caller_user_id());

ALTER TABLE "guardian_student_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guardian_student_links" FORCE ROW LEVEL SECURITY;

CREATE POLICY guardian_student_links_select_policy ON "guardian_student_links"
  FOR SELECT
  USING (
    public.app_caller_is_institution_reader()
    OR (
      guardian_user_id = public.app_caller_user_id()
      AND EXISTS (
        SELECT 1
        FROM public.guardian_consents gc
        WHERE gc.link_id = guardian_student_links.id
          AND gc.guardian_user_id = guardian_student_links.guardian_user_id
          AND gc.consent_status = 'GRANTED'
          AND gc.revoked_at IS NULL
      )
    )
  );

CREATE POLICY guardian_student_links_insert_policy ON "guardian_student_links"
  FOR INSERT
  WITH CHECK (public.app_caller_active_role() = 'MAIN_ADMIN');

ALTER TABLE "guardian_consents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guardian_consents" FORCE ROW LEVEL SECURITY;

CREATE POLICY guardian_consents_select_policy ON "guardian_consents"
  FOR SELECT
  USING (
    public.app_caller_is_institution_reader()
    OR (
      guardian_user_id = public.app_caller_user_id()
      AND consent_status = 'GRANTED'
      AND revoked_at IS NULL
    )
  );

CREATE POLICY guardian_consents_write_policy ON "guardian_consents"
  FOR INSERT
  WITH CHECK (public.app_caller_active_role() = 'MAIN_ADMIN');

CREATE POLICY guardian_consents_update_policy ON "guardian_consents"
  FOR UPDATE
  USING (public.app_caller_active_role() = 'MAIN_ADMIN')
  WITH CHECK (public.app_caller_active_role() = 'MAIN_ADMIN');

ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_events" FORCE ROW LEVEL SECURITY;

CREATE POLICY audit_events_select_policy ON "audit_events"
  FOR SELECT
  USING (
    public.app_caller_active_role() IN ('MAIN_ADMIN', 'AUDITOR', 'PRINCIPAL')
    OR (
      public.app_caller_active_role() = 'HOD'
      AND scope_department_id = ANY(public.app_caller_department_ids())
    )
    OR actor_id = public.app_caller_user_id()
  );

CREATE POLICY audit_events_insert_policy ON "audit_events"
  FOR INSERT
  WITH CHECK (
    actor_id IS NULL
    OR actor_id = public.app_caller_user_id()
    OR public.app_caller_active_role() = 'MAIN_ADMIN'
  );

ALTER TABLE "admin_bootstrap_challenges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "admin_bootstrap_challenges" FORCE ROW LEVEL SECURITY;
-- Zero policies on admin_bootstrap_challenges for attendpro_app: complete deny.

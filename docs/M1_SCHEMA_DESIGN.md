# M1_SCHEMA_DESIGN.md

**Milestone:** `M1` — Accounts, Unified Login Portal, Roles, Security, Forced RLS & Append-Only Audit
**Requirement source:** `Master Build Prompt v2` (`PART K` addition — written before creating M1 Prisma/SQL migrations), `BUILD_PLAN.md` §6.2–6.4, `AttendPro_SRS_PRD_v1.0.pdf` §10.2–10.4, `ADDENDUM_02.md`.
**Status:** Design specification (`m1-accounts` branch).

---

## 1. PostgreSQL Role & Trust Architecture

1. **Migration / Schema Owner (`postgres` / `DATABASE_ADMIN_URL`):** Used *only* by `pnpm db:migrate` and ephemeral `pnpm test:int` provisioning. Owns all schema objects and attaches `ENABLE` + `FORCE ROW LEVEL SECURITY` and `SECURITY DEFINER` functions. Never used by `apps/api`, `apps/worker`, `scripts/admin-bootstrap.mjs`, or integration test assertions.
2. **Application Runtime Role (`attendpro_app`):** `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`. Connects via `DATABASE_URL` and `TEST_DATABASE_URL`. Subject to `FORCE ROW LEVEL SECURITY` on all scoped tables. `CREATE` on `public` and `TEMP` on database are explicitly revoked. Has **zero** privileges on `admin_bootstrap_challenges`, **zero** `UPDATE`/`DELETE`/`TRUNCATE` on `audit_events`, and **`EXECUTE`** only on explicitly whitelisted `SECURITY DEFINER` functions.
3. **Dedicated Function-Owner Role (`attendpro_rls_definer` — `PROPOSED, NOT YET CONFIRMED`):** `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS`. Cannot log in; not granted to `attendpro_app` (`SET ROLE attendpro_rls_definer` fails). Holds minimal table/column privileges strictly needed by reviewed `SECURITY DEFINER` helpers (`SET search_path = pg_catalog, public, pg_temp`) so RLS scope predicates avoid infinite recursion and bootstrap checks work without loosening `FORCE RLS`.
4. **RLS Identity Trust Boundary (Explicit Limitation):** Because `attendpro_app` can invoke `pg_catalog.set_config()` in its own session/transaction, **PostgreSQL does not independently cryptographically verify that `app.user_id` and `app.active_role` originated from an authenticated session**. Server-side `AuthGuard` verifies the `HttpOnly` session cookie against `auth_sessions` before entering `withRlsContext(ctx, fn)`, which binds `app.user_id` and `app.active_role` via `pg_catalog.set_config(..., ..., true)` (`is_local = true`). This guarantees automatic clearing on `COMMIT`/`ROLLBACK` (no connection-pool identity bleed) and fail-closed `0`-row default deny when unset, while credential isolation and API guards remain mandatory primary boundaries against process compromise or direct DB credential theft.

---

## 2. Table Design Notes (`11` M1 Tables)

### 2.1 `users` (`User`)
- **Purpose:** Master identity record for staff, admins, principals, HODs, exam cell, auditors, students, and future guardian link anchors.
- **Fields:** `id`, `institutional_id`, `full_name` (Unicode), `email`, `phone` (E.164), `password_hash` (Argon2id), `mfa_enabled`, `mfa_secret_enc` (AES-256-GCM `<ver>:<iv>:<tag>:<ct>`), `status` (`INVITED` | `ACTIVE` | `LOCKED` | `SUSPENDED` | `DEACTIVATED`), `locked_until`, `failed_login_count`, `last_failed_at`, `last_active_role`, `revoked_before`, `created_at`, `updated_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** None (root identity entity).
- **Unique Constraints:** `institutional_id` unique; `LOWER(email)` unique where non-null.
- **Indexes:** `(status, institutional_id)`, `(LOWER(email))`.
- **Scope & Ownership:** Owned by Identity module. Self, Main Admin, Auditor, Principal, or HOD (only targets holding roles within HOD's departments).
- **RLS Rule:** `ENABLE` + `FORCE ROW LEVEL SECURITY`. `SELECT`: `app_caller_can_read_user(id)`. `INSERT`/`UPDATE`: Main Admin or HOD (within department scope) or self for allowed profile/security updates. No hard `DELETE`.
- **Audit Events Written:** `user.created`, `user.invited`, `user.activated`, `user.password_changed`, `user.password_reset`, `user.mfa_enrolled`, `user.mfa_disabled`, `user.mfa_admin_reset`, `user.locked`, `user.suspended`, `user.deactivated`, `user.role_switched`.
- **Retention Class:** Identity history retained per regulation + DPDP schedule (`7y` audit alignment; no hard delete).
- **Migration & Rollback Notes:** Additive table creation; rollback drops dependent M1 tables before `users`.

### 2.2 `role_assignments` (`RoleAssignment`)
- **Purpose:** Temporal, scoped ABAC/RBAC grants assigning institutional, department, section, subject, or self permissions (`FR-USR-01..03`).
- **Fields:** `id`, `user_id`, `role` (`Role` enum), `scope_type` (`INSTITUTION` | `DEPARTMENT` | `SECTION` | `SUBJECT_OFFERING` | `SELF`), `scope_id`, `valid_from`, `valid_to`, `reason`, `granted_by_id`, `revoked_at`, `revoked_by_id`, `revoke_reason`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** `user_id -> users.id`, `granted_by_id -> users.id` (nullable for bootstrap system self-grant or FK to new admin `id`), `revoked_by_id -> users.id`.
- **Unique / Check Constraints:** Check constraint requiring when `valid_to IS NOT NULL`: `valid_to > valid_from`, `valid_to <= valid_from + INTERVAL '180 days'`, and non-empty `reason`. Partial unique preventing duplicate identical active assignment `(user_id, role, scope_type, COALESCE(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE revoked_at IS NULL`.
- **Indexes:** `(user_id, revoked_at, valid_from, valid_to)`, `(scope_type, scope_id)`.
- **Scope & Ownership:** Identity module. Institution Admins manage all; HODs view/manage department-level roles (`INCHARGE`, `FACULTY`) inside their `app_caller_department_ids()`.
- **RLS Rule:** `ENABLE` + `FORCE RLS`. `SELECT`: `app_caller_is_institution_reader() OR user_id = app_caller_user_id() OR (scope_type IN ('DEPARTMENT','SECTION','SUBJECT_OFFERING') AND scope_id = ANY(app_caller_department_ids()))`. Uses `attendpro_rls_definer` helpers so there is **zero RLS recursion**.
- **Audit Events Written:** `role_assignment.created`, `role_assignment.revoked`.
- **Retention Class:** Immutable effective-dated history (`revoked_at` replaces hard delete).
- **Migration & Rollback Notes:** Additive after `users`.

### 2.3 `auth_sessions` (`AuthSession`)
- **Purpose:** Server-side session backing `HttpOnly` cookies with idle timeout (`20m` default configurable), `12h` absolute cap, and rotation on sign-in & role switch.
- **Fields:** `id`, `user_id`, `token_hash`, `active_role`, `client_summary` (masked metadata; zero raw PII), `mfa_verified_at`, `last_seen_at`, `idle_expires_at`, `absolute_expires_at`, `revoked_at`, `revoke_reason`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** `user_id -> users.id`.
- **Unique Constraints:** `token_hash` unique.
- **Indexes:** `(user_id, revoked_at, idle_expires_at)`.
- **Scope & Ownership:** Owned by session holder (`user_id = app_caller_user_id()`) or Main Admin for incident containment.
- **RLS Rule:** `ENABLE` + `FORCE RLS`. Caller sees/updates only own rows (`user_id = app_caller_user_id()`) or `app_caller_active_role() = 'MAIN_ADMIN'`.
- **Audit Events Written:** `auth.login_succeeded`, `auth.logout`, `auth.session_revoked`, `auth.sessions_revoked_all`.
- **Retention Class:** Operational security session (`1y` security log retention or purge expired).
- **Migration & Rollback Notes:** Additive after `users`.

### 2.4 `activation_tokens` (`ActivationToken`)
- **Purpose:** Single-use 72-hour account activation links (`AT-24`) with explicit invalidation on resend (`ADDITIONS TO v2`).
- **Fields:** `id`, `user_id`, `token_hash`, `issued_by_id`, `expires_at`, `used_at`, `invalidated_at`, `invalidation_reason`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** `user_id -> users.id`, `issued_by_id -> users.id`.
- **Unique Constraints:** `token_hash` unique.
- **Indexes:** `(user_id, used_at, invalidated_at)`.
- **Scope & Ownership:** Managed by invitation workflow (`Main Admin` / scoped `HOD`).
- **RLS Rule:** `ENABLE` + `FORCE RLS`. `attendpro_rls_definer` reads pre-auth token status via `auth_resolve_activation_token`; authenticated writes restricted to admin/HOD or matching `user_id` inside activation transaction.
- **Audit Events Written:** `user.invited`, `user.invite_resent`, `user.invite_expired_rejected`, `user.activated`.
- **Retention Class:** Security lifecycle (`1y`).
- **Migration & Rollback Notes:** Additive after `users`.

### 2.5 `password_reset_tokens` (`PasswordResetToken`)
- **Purpose:** Single-use 30-minute forgot-password links (`G-01`) triggering global session revocation upon reset.
- **Fields:** `id`, `user_id`, `token_hash`, `expires_at`, `used_at`, `invalidated_at`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** `user_id -> users.id`.
- **Unique Constraints:** `token_hash` unique.
- **Indexes:** `(user_id, expires_at)`.
- **Scope & Ownership:** System auth flow (`G-01`).
- **RLS Rule:** `ENABLE` + `FORCE RLS`. Pre-auth resolution strictly via `auth_resolve_reset_token`.
- **Audit Events Written:** `auth.password_reset_requested`, `auth.password_reset_completed`.
- **Retention Class:** Security lifecycle (`1y`).
- **Migration & Rollback Notes:** Additive after `users`.

### 2.6 `otp_challenges` (`OtpChallenge`)
- **Purpose:** Student 6-digit one-time codes (`10m` TTL, max `5` attempts, Mailpit-only in development per `G-06`).
- **Fields:** `id`, `user_id`, `code_hash`, `channel` (`EMAIL_MAILPIT` in dev), `expires_at`, `attempts`, `consumed_at`, `invalidated_at`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** `user_id -> users.id`.
- **Unique Constraints:** Partial/active challenge indexing per user.
- **Indexes:** `(user_id, consumed_at, expires_at)`.
- **Scope & Ownership:** Student auth (`G-06`).
- **RLS Rule:** `ENABLE` + `FORCE RLS`. Scoped to `user_id` / auth helper.
- **Audit Events Written:** `auth.otp_requested`, `auth.otp_failed`, `auth.otp_verified`.
- **Retention Class:** Short-lived security event (`1y`).
- **Migration & Rollback Notes:** Additive after `users`.

### 2.7 `mfa_recovery_codes` (`MfaRecoveryCode`)
- **Purpose:** Stores 10 single-use hashed recovery codes per TOTP enrolment batch (`G-03`).
- **Fields:** `id`, `user_id`, `batch_id`, `code_hash`, `used_at`, `revoked_at`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** `user_id -> users.id`.
- **Unique Constraints:** `(user_id, code_hash)` unique.
- **Indexes:** `(user_id, batch_id, used_at, revoked_at)`.
- **Scope & Ownership:** MFA owner (`user_id`).
- **RLS Rule:** `ENABLE` + `FORCE RLS`. Strictly `user_id = app_caller_user_id()` (read count / regenerate) + `auth_consume_recovery_code` definer helper during login MFA step.
- **Audit Events Written:** `auth.mfa_recovery_codes_generated`, `auth.mfa_recovery_code_used`.
- **Retention Class:** Active account lifetime; revoked codes retained for audit (`1y`).
- **Migration & Rollback Notes:** Additive after `users`.

### 2.8 `guardian_student_links` (`GuardianStudentLink` — `AT-27` scope only)
- **Purpose:** Relational link between a guardian `User` and student `User` solely to evaluate `AT-27` consent isolation (Guardian Portal UI/endpoints remain `OUT`).
- **Fields:** `id`, `guardian_user_id`, `student_user_id`, `relationship`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** `guardian_user_id -> users.id`, `student_user_id -> users.id`.
- **Unique Constraints:** Unique `(guardian_user_id, student_user_id)`.
- **Indexes:** `(guardian_user_id)`, `(student_user_id)`.
- **Scope & Ownership:** Governance / consent boundary.
- **RLS Rule:** `ENABLE` + `FORCE RLS`. Guardian sees link **only** when a matching active granted row exists in `guardian_consents`; zero rows returned otherwise (`AT-27`).
- **Audit Events Written:** `guardian_link.created` (via seed/admin migration test fixture).
- **Retention Class:** Governance history (never hard-deleted).
- **Migration & Rollback Notes:** Additive after `users`.

### 2.9 `guardian_consents` (`GuardianConsent` — `AT-27` scope only)
- **Purpose:** Consent record gating any guardian read check (`PENDING` | `GRANTED` | `REVOKED`) with notice version (`AT-27`, `D-09`).
- **Fields:** `id`, `link_id`, `guardian_user_id`, `student_user_id`, `notice_version`, `consent_status`, `granted_at`, `revoked_at`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** `link_id -> guardian_student_links.id`, `guardian_user_id -> users.id`, `student_user_id -> users.id`.
- **Unique Constraints:** Partial unique active consent per `(guardian_user_id, student_user_id) WHERE revoked_at IS NULL`.
- **Indexes:** `(guardian_user_id, consent_status, revoked_at)`.
- **Scope & Ownership:** Data governance (`AT-27`).
- **RLS Rule:** `ENABLE` + `FORCE RLS`. Guardian can query only `guardian_user_id = app_caller_user_id() AND consent_status = 'GRANTED' AND revoked_at IS NULL`; institution admin/auditor read permitted.
- **Audit Events Written:** `guardian_consent.recorded`, `guardian_consent.revoked`.
- **Retention Class:** Governance/consent audit (`7y` proposed).
- **Migration & Rollback Notes:** Additive after `guardian_student_links`.

### 2.10 `audit_events` (`AuditEvent` — Append-Only)
- **Purpose:** Tamper-resistant institutional audit trail (`FR-COR-07`, `AT-09`).
- **Fields:** `id`, `actor_id`, `actor_role`, `entity_type`, `entity_id`, `scope_department_id`, `action`, `old_json`, `new_json`, `reason`, `correlation_id`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** `actor_id -> users.id` (nullable for pre-auth system rejection events).
- **Unique Constraints:** None.
- **Indexes:** `(entity_type, entity_id)`, `(actor_id, created_at)`, `(scope_department_id, created_at)`, `(action, created_at)`.
- **Scope & Ownership:** Audit module. Main Admin & Auditor see institution-wide; Principal sees non-secret institution events; HOD sees `scope_department_id = ANY(app_caller_department_ids())`.
- **RLS & Immutability Rule:** `ENABLE` + `FORCE RLS`. `REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_events FROM PUBLIC, attendpro_app, attendpro_rls_definer;`. Trigger `BEFORE UPDATE OR DELETE ON public.audit_events` always raises `'audit_events is append-only'`.
- **Audit Events Written:** All system, auth, role, bootstrap rejection, and security events.
- **Retention Class:** `7` years proposed (`D-15`), legal-hold aware.
- **Migration & Rollback Notes:** Drop trigger before drop table on down migration.

### 2.11 `admin_bootstrap_challenges` (`AdminBootstrapChallenge`)
- **Purpose:** Out-of-band one-time 256-bit SHA-256 authorization challenge required for `auth_create_initial_main_admin()`.
- **Fields:** `id`, `token_hash`, `expires_at`, `failed_attempts`, `consumed_at`, `created_at`.
- **Primary Key:** `id UUID DEFAULT gen_random_uuid()`
- **Foreign Keys:** None.
- **Unique Constraints:** `token_hash` unique; partial unique `uq_single_active_bootstrap_challenge ON admin_bootstrap_challenges ((1)) WHERE consumed_at IS NULL` enforcing at most one active unconsumed challenge at a time.
- **Indexes:** `(consumed_at, expires_at)`.
- **Scope & Ownership:** Migration/operator role creates challenge row via `DATABASE_ADMIN_URL` (`REVOKE ALL ON public.admin_bootstrap_challenges FROM PUBLIC, attendpro_app`); `attendpro_rls_definer` holds **only** `SELECT, UPDATE (consumed_at, failed_attempts)` (`no INSERT`, `no DELETE`).
- **RLS Rule:** `ENABLE` + `FORCE RLS` with **zero** `attendpro_app` policies (completely inaccessible to `attendpro_app` queries).
- **Audit Events Written:** `admin.bootstrap_rejected`, `admin.bootstrapped`, `admin.bootstrap_already_completed`.
- **Retention Class:** Security lifecycle (`1y`).
- **Migration & Rollback Notes:** Additive; drop index & table on rollback.

---

## 3. `SECURITY DEFINER` Function Inventory (`15` Functions)

Every function below (`1` through `15`, matching `packages/db/prisma/migrations/20261210000000_m1_identity_rbac_audit/migration.sql` §5.1–§5.15 and the `15` `GRANT EXECUTE` statements) is owned by `attendpro_rls_definer` (`NOLOGIN BYPASSRLS`), pins `SET search_path = pg_catalog, public, pg_temp`, revokes `EXECUTE` from `PUBLIC`, and grants `EXECUTE` strictly to `attendpro_app`:

| # | Function | Arguments | Return / Purpose |
|---|---|---|---|
| 1 | `public.app_caller_user_id()` | none | Parses `app.user_id` transaction GUC as `UUID` (or `NULL`). |
| 2 | `public.app_caller_active_role()` | none | Parses `app.active_role` transaction GUC as `"Role"` (or `NULL`). |
| 3 | `public.app_caller_is_institution_reader()` | none | Checks active `MAIN_ADMIN`/`PRINCIPAL`/`AUDITOR` assignment without RLS recursion. |
| 4 | `public.app_caller_department_ids()` | none | Returns active `DEPARTMENT` `scope_id[]` for caller + active role without RLS recursion. |
| 5 | `public.app_caller_can_read_user(UUID)` | `p_target_user_id` | Self, institution readers, or `HOD` department-scoped target visibility. |
| 6 | `public.app_user_has_no_assignments(UUID)` | `p_target_user_id` | Allows `HOD` `INSERT ... RETURNING *` visibility strictly for transient unassigned `INVITED` rows within creating transaction before role insert commits. |
| 7 | `public.auth_main_admin_exists()` | none | Checks if any non-deactivated `MAIN_ADMIN` assignment exists. |
| 8 | `public.auth_create_initial_main_admin(...)` | bootstrap token hash, admin fields, encrypted TOTP, recovery hashes | Advisory-locked initial bootstrap returning `(ok, status_code, user_id, attempts_remaining)`. Never raises on invalid/expired/locked/already-bootstrapped tokens so `failed_attempts` and `admin.bootstrap_rejected` audit rows commit. |
| 9 | `public.auth_lookup_login_identity(TEXT)` | `p_identifier` | Pre-auth lookup by `institutional_id` or case-insensitive `email`. |
| 10 | `public.auth_list_active_roles_for_user(UUID)` | `p_user_id` | Lists active non-revoked role assignments for sign-in / role resolution. |
| 11 | `public.auth_record_login_failure(UUID, INT, INT)` | `p_user_id`, lockout mins, max attempts | Increments failed count and sets `LOCKED` + `locked_until` atomically (`AT-25`). |
| 12 | `public.auth_resolve_session_by_token_hash(TEXT)` | `p_token_hash` | Pre-auth session & user status lookup inside `AuthGuard`. |
| 13 | `public.auth_resolve_activation_token(TEXT)` | `p_token_hash` | Pre-auth 72h invite lookup (`AT-24`). |
| 14 | `public.auth_resolve_reset_token(TEXT)` | `p_token_hash` | Pre-auth 30m password-reset token lookup (`G-01`). |
| 15 | `public.auth_consume_recovery_code(UUID, TEXT)` | `p_user_id`, `p_code_hash` | Atomically marks one unused MFA recovery code used (`G-03`). |

# MVP_FEATURE_CHART.md

Live feature status matrix for **AttendPro MVP (Release 1)**.

> **Repository provenance note:** `docs/MVP_FEATURE_CHART.md` did not exist in the repository prior to Stage 0 (created during Stage 0), and none of the workspace PDFs (`AttendPro_SRS_PRD_v1.0.pdf`, `BUILD_PLAN.md`, `build plane 0.1.pdf`, `Academic_Attendance_App_SRS_PRD.pdf`, `College_Attendance_Platform_Enterprise_Implementation_Specification.pdf`) contain pre-existing sections `3.1` to `3.16`. To match the requested structure, this matrix organizes every Release 1 feature (from `Master Build Prompt v2` Parts G–H, `ADDENDUM_01.md`, `BUILD_PLAN.md`, and `AttendPro_SRS_PRD_v1.0.pdf`) into sections **3.1 to 3.16**, with one row per feature and one `OUT` row per Release 1 exclusion.

**Status legend:** `DONE` | `PARTIAL` | `TODO` | `BLOCKED` | `OUT` | `SIGN-OFF`

---

## Overall Progress Summary (by Milestone Weight)

| Milestone | Scope | Weight | Status | Weighted Progress | Gate |
|---|---|---|---|---|---|
| **M0** | Bootstrap, Native Local Stack, CI & Real-Data Guards | 5% | `DONE` (`G0` Approved) | 5.0% | `G0` (APPROVED) |
| **M1** | Accounts, Login Portal, Roles, Security, RLS, Audit | 10% | `DONE` (`SIGNOFF-M1` Approved, PR #1 merged) | 10.0% | `PLAN-M1` (APPROVED) / `SIGNOFF-M1` (APPROVED) |
| **M2** | Institution Structure & Student Transfers | 8% | `IMPLEMENTED` (Pending `SIGNOFF-M2`) | 0.0% (8.0% pending `SIGNOFF-M2`) | `PLAN-M2` (APPROVED) / `SIGNOFF-M2` |
| **M3** | Excel & CSV Import Centre | 12% | `TODO` | 0.0% | `PLAN-M3` / `SIGNOFF-M3` |
| **M4** | Timetable & Session Generation | 10% | `TODO` | 0.0% | `PLAN-M4` / `SIGNOFF-M4` |
| **M5** | Attendance Register, Submission, Receipts, Offline Drafts | 12% | `TODO` (plan blocked on `Q-05`) | 0.0% | `PLAN-M5` / `SIGNOFF-M5` |
| **M6** | Corrections, Leave, On Duty & Period Transitions | 8% | `TODO` | 0.0% | `PLAN-M6` / `SIGNOFF-M6` |
| **M7** | Policy, Calculations, Analytics, Charts & Portals | 13% | `TODO` | 0.0% | `PLAN-M7` / `SIGNOFF-M7` |
| **M8** | Reports, Excel Exports, Emails, Notifications, Data Gov | 13% | `TODO` | 0.0% | `PLAN-M8` / `SIGNOFF-M8` |
| **M9** | Hardening, Load, Accessibility & Runbooks | 6% | `TODO` | 0.0% | `PLAN-M9` / `SIGNOFF-M9` |
| **Launch** | Launch Readiness, Pilot Dataset & Rollout Rehearsal | 3% | `TODO` | 0.0% | `LAUNCH` |
| **Total** | | **100%** | **M0 + M1 `DONE` (`15.0%`); M2 `IMPLEMENTED` (`23.0%` incl. pending `SIGNOFF-M2`)** | **15.0% (confirmed; 23.0% incl. pending M2)** | |

---

## 3.1 M0: Bootstrap, Local Stack, CI & Real-Data Guards (5%)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M0-01 | pnpm workspace + Turborepo monorepo (`apps/*`, `packages/*`) | System / Engineering | M0 | `DONE` | `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json` | None (M0) | Node 24.11.0, pnpm 10.15.1 | M0 | `pnpm build` (6/6 exit 0), `pnpm typecheck` (10/10 exit 0) | ESLint peer warning `KI-001` (S4) |
| F-M0-02 | Windows-first scripts (`PowerShell` & `cmd`, `.gitattributes`, `.gitignore`) | System / Engineering | M0 | `DONE` | `.gitignore`, `.gitattributes`, `scripts/*.mjs` | None (M0) | Node.js | M0 | All 11 root scripts run natively in PowerShell; `git ls-files .env` empty | None |
| F-M0-03 | PostgreSQL 16 + Prisma 7.10.1 migration & non-owner role `attendpro_app` (`NOBYPASSRLS`) | System / Engineering | M0 | `DONE` | `packages/db/prisma/schema.prisma`, `packages/db/src/index.ts`, `scripts/db-migrate.mjs` | Scoped M1+ tables & RLS policies in M1 | Local PostgreSQL 16 | M0, ADR-004 | `pnpm db:migrate` exit 0; `pnpm services:check` Postgres `[PASS]` | None |
| F-M0-04 | Memurai Developer (Redis-compatible `:6379`) connectivity check & script | System / Engineering | M0 | `DONE` | `scripts/services-check.mjs`, `apps/api/src/health/health.service.ts`, `apps/worker/src/main.ts` | Production licence check before launch | Memurai Windows service | M0 | `pnpm services:check` Redis `[PASS]`; API & Worker `/health` report `redis: up` | None |
| F-M0-05 | Mailpit (`MAILPIT_PATH` / `PATH`, SMTP `:1025`, Web UI `:8025`) check & startup helper | System / Engineering | M0 | `DONE` | `scripts/services-check.mjs`, `scripts/dev.mjs`, `apps/api/src/health/health.service.ts` | None (M0) | Mailpit binary at `MAILPIT_PATH` | M0 | `pnpm services:check` Mailpit `[PASS]`; API `/health` reports `mailpit: up` | None |
| F-M0-06 | `StoragePort` & `LocalStorageAdapter` (`.local-storage/`, no MinIO/Docker) | System / Engineering | M0 | `DONE` | `apps/api/src/storage/storage.port.ts`, `apps/api/src/storage/local-storage.adapter.ts` | `S3StorageAdapter` for staging/prod | Filesystem `.local-storage/` | M0, ADR-001 | `pnpm services:check` `[PASS]`; API `/health` reports `storage: up` | None |
| F-M0-07 | API health endpoint `GET /api/v1/health` (DB, Redis, Mailpit, Storage, `demoSeedLoaded`) | System / Ops | M0 | `DONE` | `apps/api/src/health/health.controller.ts`, `apps/api/src/health/health.service.ts` | Production terse mode (`G-10`) in M9 | Postgres, Memurai, Mailpit, `.local-storage` | M0, G-10 (M9) | `pnpm dev` HTTP 200 `{status:"ok", database:"up", redis:"up", mailpit:"up", storage:"up"}` | None |
| F-M0-08 | Worker health endpoint `GET /health` & Next.js web bootstrap (`/`) | System / Ops | M0 | `DONE` | `apps/worker/src/main.ts`, `apps/web/src/app/page.tsx`, `apps/web/src/components/DemoBanner.tsx` | Role routes in M1 | Postgres, Memurai | M0 | Worker `/health` HTTP 200 `status:"ok"`; Web `/` HTTP 200 | None |
| F-M0-09 | Synthetic demo seed (`db:seed:dev`) & non-production `DEMO DATA` banner (`GUARD-03`) | System / QA | M0 | `DONE` | `infra/seed/seed-dev.mjs`, `packages/shared/src/index.ts`, `apps/web/src/components/DemoBanner.tsx` | Full 8,260-user seed expansion in M1–M4 | Postgres | M0, GUARD-03 | `pnpm db:seed:dev` exit 0; `/api/v1/health` `demoSeedLoaded: true`; Playwright checks banner | None |
| F-M0-10 | Mock-data CI guard (`GUARD-01`) & failure proof (`GUARD-02`, `AT-40`) | System / CI | M0 | `DONE` | `scripts/check-mock-data.mjs`, `scripts/test-mock-guard.mjs` | None | Node.js | AT-40, GUARD-01, GUARD-02 | `pnpm test` runs `guard:mock` & `guard:mock:test` (exit 0) | None |
| F-M0-11 | `packages/domain` initial core types/helpers & Vitest smoke unit tests | System / Engineering | M0 | `DONE` | `packages/domain/src/index.ts`, `packages/domain/test/index.test.ts` | Full calculation engine in M7 | Vitest | M0 | `pnpm test` `14/14` tests pass (exit 0) | None |
| F-M0-12 | Integration test harness (`Supertest` + ephemeral `attendpro_test`) & Playwright+axe E2E harness | System / QA | M0 | `DONE` | `scripts/test-int.mjs`, `apps/api/test/health.int.test.ts`, `apps/web/e2e/home.spec.ts` | M1–M9 test suites | Postgres, Memurai, Mailpit, Playwright Chromium | M0 | `pnpm test:int` (1/1 exit 0); `pnpm e2e` (1/1 WCAG 2.2 AA 0 violations exit 0) | None |
| F-M0-13 | GitHub Actions CI with native runner PostgreSQL & Redis (no Docker/service containers) | System / CI | M0 | `DONE` | `.github/workflows/ci.yml`, `docs/DECISIONS.md` (`ADR-003`) | None | GitHub Actions runner | M0, ADR-003 | Run `48287542395` on `main` (`16faffb60a5052b3cc4dc6a32bb3fabb39f53e1e`) `success` | None |

---

## 3.2 Single Login Portal & Role Redirects (`PART G` / M1)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-LOGIN-01 | Unified `/login` sign-in page for all roles (no separate per-role login pages) | All Roles | M1 | `DONE` | `apps/web/src/app/login/page.tsx`, `login-client.tsx` | None (`SIGNOFF-M1` Approved) | M0 web shell | AT-09 | `pnpm e2e` (`m1-auth-rbac.spec.ts`), axe `0` violations | None |
| F-LOGIN-02 | Post-login redirect to exact role home (`/admin`, `/principal`, `/hod`, `/incharge`, `/faculty`, `/student`, `/exam`, `/audit`) | All Roles | M1 | `DONE` | `packages/domain/src/identity/permissions.ts`, `apps/web/src/app/(admin|principal|hod|incharge|faculty|student|exam|audit)/page.tsx` | None (`SIGNOFF-M1` Approved; placeholders for M2+ portals) | F-LOGIN-01, M1 auth | AT-09 | `pnpm test` (`permissions.test.ts`), `pnpm test:int`, `pnpm e2e` | None |
| F-LOGIN-03 | Last-role landing memory & header role switcher (`G-04`) for multi-role accounts | Multi-role users | M1 | `DONE` | `apps/api/src/auth/auth.service.ts` (`switchRole`), `apps/web/src/components/app-shell.tsx` | None (`SIGNOFF-M1` Approved; `G-04` policy `DEFAULT`) | F-LOGIN-02 | G-04 | `auth-rbac.int.spec.ts` + `m1-auth-rbac.spec.ts` (`INCHARGE -> FACULTY`) | `G-04` DEFAULT |
| F-LOGIN-04 | Uniform failed sign-in error (never reveal whether account exists) | Unauthenticated | M1 | `DONE` | `apps/api/src/auth/auth.service.ts`, `apps/web/src/app/login/login-client.tsx` | None (`SIGNOFF-M1` Approved) | F-LOGIN-01 | Security | `auth-rbac.int.spec.ts` + `m1-auth-rbac.spec.ts` | None |
| F-LOGIN-05 | Signed-out return-to-URL flow (redirect back only if role permits) | All Roles | M1 | `DONE` | `packages/domain/src/identity/permissions.ts` (`isSafeReturnPath`), `apps/web/src/components/app-shell.tsx` | None (`SIGNOFF-M1` Approved) | F-LOGIN-02 | AT-09 | `permissions.test.ts` + `m1-auth-rbac.spec.ts` (`/admin -> /login?next=%2Fadmin`) | None |
| F-LOGIN-06 | Protected route unauthorized view (`"You do not have access to this page"`, zero data) | All Roles | M1 | `DONE` | `apps/web/src/components/app-shell.tsx`, `apps/api/src/auth/permission.guard.ts` | None (`SIGNOFF-M1` Approved) | F-LOGIN-02 | AT-09 | `m1-auth-rbac.spec.ts` (`FACULTY` on `/admin`) + `auth-rbac.int.spec.ts` | None |

---

## 3.3 M1: Accounts, Authentication, MFA & Sessions (`PART H.1` — 10% shared with 3.4)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M1-01 | One-time first Main Admin setup script (`npm run admin:bootstrap`, audit-logged, disabled after first admin) | Operator / Main Admin | M1 | `DONE` | `scripts/admin-bootstrap-prepare.mjs`, `scripts/admin-bootstrap.mjs`, `scripts/lib/bootstrap-input.mjs`, `packages/db/.../migration.sql` (`auth_create_initial_main_admin`) | None (`G-02` & `attendpro_rls_definer`/bootstrap design `PROPOSED`) | M1 User schema | G-02 | `bootstrap-input.test.mjs` (`8/8`) + `01-db-security.int.spec.ts` (hidden TTY, `--token-stdin`, 5th fail locks, 1x success, 2nd rejected) | `G-02` DEFAULT |
| F-M1-02 | User invitation, 72-hour single-use activation link, reissue & resend invalidating previous link (resends/expiries logged) | Main Admin, HOD, Invited User | M1 | `DONE` | `apps/api/src/users/users.service.ts`, `apps/api/src/auth/auth.service.ts`, `apps/web/src/app/activate/[token]/page.tsx` | Production SMTP creds (`Q-10`) | Mailpit SMTP / MailService | AT-24 | `02-auth-rbac.int.spec.ts` (72h expiry, resend invalidates prior token, audit logs) | `Q-10` for prod email |
| F-M1-03 | Password policy (>=10 chars, breached-password check, Argon2id hashing) | All Roles | M1 | `DONE` | `packages/domain/src/identity/policies.ts`, `apps/api/src/security/crypto.service.ts` | None (`SIGNOFF-M1` Approved) | `argon2@0.45.2` | Security | `policies.test.ts` (3), `crypto.service.spec.ts` (3), `02-auth-rbac.int.spec.ts` | None |
| F-M1-04 | Forgot password (no account enumeration, 30-minute single-use link, revokes all sessions) | All Roles | M1 | `DONE` | `apps/api/src/auth/auth.service.ts`, `apps/web/src/app/forgot-password/page.tsx`, `reset-password/[token]/page.tsx` | None (`G-01` `DEFAULT`) | Mailpit SMTP / MailService | G-01 | `02-auth-rbac.int.spec.ts` + `m1-auth-rbac.spec.ts` | `G-01` DEFAULT |
| F-M1-05 | Change password while signed in (requires current password verification) | All Roles | M1 | `DONE` | `apps/api/src/auth/auth.service.ts`, `apps/web/src/app/account/security/page.tsx` | None (`SIGNOFF-M1` Approved) | F-M1-03 | Security | `02-auth-rbac.int.spec.ts` & `/account/security` build/E2E | None |
| F-M1-06 | TOTP MFA enrolment, sign-in verification & disabling with valid code (mandatory for Admin/Principal/HOD/Auditor) | Privileged + Optional Faculty | M1 | `DONE` | `apps/api/src/security/crypto.service.ts`, `apps/api/src/auth/auth.service.ts`, `scripts/mfa-rotate-keys.mjs`, `apps/web/src/app/login/login-client.tsx` | None (`SIGNOFF-M1` Approved) | AES-256-GCM key ring, `otpauth` | Security | `crypto.service.spec.ts`, `02-auth-rbac.int.spec.ts`, `m1-auth-rbac.spec.ts`, `01-db-security.int.spec.ts` (`mfa:rotate-keys`) | None |
| F-M1-07 | MFA recovery codes (10 single-use hashed codes shown once, MFA-gated regeneration) | MFA Users | M1 | `DONE` | `migration.sql` (`auth_consume_recovery_code`), `apps/api/src/auth/auth.service.ts`, `apps/web/src/app/account/security/page.tsx` | None (`G-03` `DEFAULT`) | F-M1-06 | G-03 | `crypto.service.spec.ts` + `02-auth-rbac.int.spec.ts` (consume once, replay 401) | `G-03` DEFAULT |
| F-M1-08 | Account lockout (5 failed attempts in 15 min -> 15 min lock + email + NAT-safe rate limits) | Security / All Users | M1 | `DONE` | `migration.sql` (`auth_record_login_failure`), `apps/api/src/redis/rate-limit.service.ts`, `apps/api/src/auth/auth.service.ts` | Rate limits remain `PROPOSED, NOT YET CONFIRMED` | Memurai Redis | AT-25 | `02-auth-rbac.int.spec.ts` (5 bad fails -> `423` + lockout alert email; 11th req -> `429`) | Rate limits PROPOSED |
| F-M1-09 | Session management (20-min idle, 12-hour max, Secure/HttpOnly/SameSite, ID rotation, list/revoke others) | All Roles | M1 | `DONE` | `apps/api/src/auth/auth.guard.ts`, `auth.service.ts`, `csrf.middleware.ts`, `apps/web/src/app/account/security/page.tsx` | None (`SIGNOFF-M1` Approved) | Postgres + CSRF middleware | Security | `02-auth-rbac.int.spec.ts` (cookie/CSRF/rotation/revoke) + `m1-auth-rbac.spec.ts` | None |
| F-M1-10 | Student 6-digit one-time code (10 min expiry, max 5 attempts, email delivery until SMS approved) | Student | M1 | `DONE` | `apps/api/src/auth/auth.service.ts`, `apps/web/src/app/login/login-client.tsx` | Prod SMS (`G-06`/`Q-10` open; dev uses Mailpit only) | Mailpit SMTP / MailService | G-06 | `02-auth-rbac.int.spec.ts` (dev Mailpit/capture channel) | Real SMS untested (`G-06` DEFAULT) |
| F-M1-11 | User suspension & deactivation revoking all sessions and tokens within 5 minutes | Main Admin | M1 | `DONE` | `apps/api/src/users/users.service.ts` (`setUserAccountStatus`), `apps/web/src/components/user-directory-panel.tsx` | None (`SIGNOFF-M1` Approved) | F-M1-09 | Security | `02-auth-rbac.int.spec.ts` (instant `401` on revoked token after suspend) | None |

---

## 3.4 M1: Roles, Scope, Permission Matrix, RLS & Audit (`PART H.1`)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M1-12 | Scoped role assignments (institution, department, section, subject, self) & temporary expiry (<=180d + reason) | Main Admin, HOD | M1 | `DONE` | `packages/db/prisma/schema.prisma`, `apps/api/src/users/users.service.ts`, `packages/domain/src/identity/policies.ts` | None (`SIGNOFF-M1` Approved) | M1 User schema | Security | `policies.test.ts` + `02-auth-rbac.int.spec.ts` (>180d rejected `400`, <=180d w/ reason accepted) | None |
| F-M1-13 | Central permission matrix & server endpoint guard + generated SRS §5.5 permission tests | System / All Roles | M1 | `DONE` | `packages/domain/src/identity/permissions.ts`, `apps/api/src/auth/permission.guard.ts`, `packages/domain/src/identity/permissions.test.ts` | None (`SIGNOFF-M1` Approved) | F-M1-12 | AT-09, SRS §5.5 | `permissions.test.ts` (full 28x9 matrix) + `02-auth-rbac.int.spec.ts` | None |
| F-M1-14 | PostgreSQL Row-Level Security (`ENABLE` & `FORCE`) enforced via `attendpro_app` (`NOBYPASSRLS`) | System / DB | M1 | `DONE` | `packages/db/prisma/migrations/20261210000000_m1_identity_rbac_audit/migration.sql`, `packages/db/src/rls.ts`, `scripts/db-migrate.mjs`, `scripts/test-int.mjs` | `attendpro_rls_definer` design remains `PROPOSED` | M0 Postgres non-owner role | AT-09, ADR-004 | `01-db-security.int.spec.ts` + `02-auth-rbac.int.spec.ts` (0 cross-dept rows; UTC tz safe) | Definer design PROPOSED |
| F-M1-15 | Append-only audit log writer (no update or delete code paths; DB + test verification) | System / Auditor | M1 | `DONE` | `migration.sql` (`audit_events_immutable_tg`), `apps/api/src/audit/*`, `apps/web/src/app/audit/page.tsx` | None (`SIGNOFF-M1` Approved) | Postgres | Security | `01-db-security.int.spec.ts` (UPDATE/DELETE rejected for `attendpro_app` & owner) + `m1-auth-rbac.spec.ts` | None |
| F-M1-16 | Guardian consent check for `AT-27` (`guardian_student_links` & `guardian_consents` with RLS; zero-access check when consent absent; no guardian UI, endpoints or notifications) | Guardian (backend RLS/service check only) | M1 | `DONE` | `packages/db/prisma/schema.prisma`, `migration.sql`, `packages/domain/src/identity/permissions.ts` | Guardian Portal stays `OUT` | F-M1-14 | AT-27 | `permissions.test.ts` + `01-db-security.int.spec.ts` (0 rows w/o GRANT, visible on GRANT, 0 rows on REVOKE) | Guardian Portal OUT |

---

## 3.5 M2: Institution Structure & Student Transfers (`PART H.2` — 8%)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M2-01 | Singleton institution profile (`institution_profiles`: name, `logo_storage_key` `NULL`, letterhead, provisional `NULL` timezone, Mon–Sat, 8 periods) + `pnpm institution:init`; logo upload **`BLOCKED / DEFERRED`** | Main Admin (write), Verified Non-Exam Roles (read), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `packages/db/prisma/migrations/20261211000000_m2_structure_transfers_rls/migration.sql`, `scripts/institution-init.mjs`, `apps/api/src/structure/institution.{controller,service}.ts`, `apps/web/src/components/institution-structure-panel.tsx` | Logo upload deferred pending `Q-15` & `StoragePort`; awaiting `SIGNOFF-M2` | M1 Auth/RBAC, M0 `StoragePort` | `AT-M2-01`, `AT-M2-02`, `AT-M2-SEC` | `03-m2-sec-privileges.int.spec.ts` (`pnpm institution:init` once + `409` duplicate + `501 LOGO_UPLOAD_DEFERRED_Q15`), `m2-structure.spec.ts` (Playwright + axe) | `Q-09`, `Q-15`, `Q-16`, `M2-DEC-05`, `M2-DEC-06` |
| F-M2-02 | Immutable, gapless contiguous effective-dated attendance statuses (`attendance_status_definitions`: 7 fixed codes, `counts_as`, `0.00..1.00` weights for `ATTENDED` only, `NOT_RECORDED` locked `BLOCKING`) | Main Admin (write), Verified Non-Exam Roles (read), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `packages/domain/src/structure/statuses.ts`, `packages/db/prisma/migrations/20261211000000_m2_structure_transfers_rls/migration.sql`, `apps/api/src/structure/institution.service.ts` | Contiguous status replacement verified; awaiting `SIGNOFF-M2` | M1 RBAC/RLS, `btree_gist` | `AT-M2-S01`–`AT-M2-S05`, `G-09` | `statuses.test.ts` (3 tests), `03-m2-sec-privileges.int.spec.ts` (`AT-M2-S01`–`S04` weights, `42501` vs `23514` `#35`/`#36`, pre-read advisory lock) | `D-04`, `D-11`, `G-09`, `Q-13`, `Q-16`, `M2-DEC-05`, `M2-DEC-07` |
| F-M2-03 | Department CRUD & archive (`FR-ORG-07`), FK/UTC date-parity `department_hod_pointers` (`ACTIVE`/`VACANT`) & strictly append-only `department_hod_histories` (`SELECT, INSERT` only) | Main Admin (write), Principal/Auditor (read), HOD (own dept), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `packages/db/prisma/migrations/20261211000000_m2_structure_transfers_rls/migration.sql`, `apps/api/src/structure/departments.{controller,service}.ts`, `apps/web/src/components/institution-structure-panel.tsx` | Live HOD pointer & reconciliation implemented; awaiting `SIGNOFF-M2` | M1 `role_assignments`, RLS | `AT-01`, `FR-ORG-07`, `AT-M2-03`–`AT-M2-05`, `AT-M2-H01`, `AT-M2-H02` | `04-m2-structure-delegates.int.spec.ts` (`201`/`409` concurrent HOD race, `42501` history immutability, `#33` trigger parity, `#27` sub-day UTC reconciliation) | `Q-09`, `Q-16`, `D-01`, `M2-DEC-03` |
| F-M2-04 | Overlay department delegates (`department_delegates` on active dept `FACULTY`/`INCHARGE`, closed 9-cap allowlist -> 4 coarse-mapped M1 permissions with dual ceiling on `manage_section_incharges`, inclusive UTC `valid_to`, max `180` inclusive calendar days `valid_to <= valid_from + 179`) | Main Admin, HOD (own dept), Overlay Delegate (`FACULTY`/`INCHARGE`), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `packages/domain/src/structure/delegates.ts`, `apps/api/src/auth/permission.guard.ts`, `apps/api/src/structure/delegate-access.service.ts`, `apps/api/src/structure/departments.service.ts` | Overlay delegates, dual ceiling & `tx_expiry` implemented; awaiting `SIGNOFF-M2` | F-M2-03, M1 `PERMISSION_MATRIX`, `btree_gist` | `AT-M2-D01`–`AT-M2-D06`, `AT-M2-06` | `delegates.test.ts` (3 tests), `04-m2-structure-delegates.int.spec.ts` (`180`-day inclusive bounds, `#41` trigger, dual ceiling `AT-M2-D02`, `23P01` grant overlap `AT-M2-D05`, `#26` single `delegate.expired` audit, failure disconnect -> `500` zero audit) | `Q-09`, `Q-11`, `Q-16`, `M2-DEC-01` |
| F-M2-05 | Programmes, academic years & semesters management (`programmes`, `academic_years`, `semesters`) with unique codes, date containment triggers & archive flags | Main Admin (all), HOD/Overlay Delegate (`manage_programmes` only), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `apps/api/src/structure/academics.{controller,service}.ts`, `packages/db/prisma/migrations/20261211000000_m2_structure_transfers_rls/migration.sql` | Hierarchy CRUD & containment trigger implemented; awaiting `SIGNOFF-M2` | M1 RBAC/RLS | `AT-M2-07`, `AT-M2-08`, `AT-M2-X01` | `04-m2-structure-delegates.int.spec.ts` (`AT-M2-07`–`08`, `#37` semester date containment `422`) | `Q-09`, `Q-16` |
| F-M2-06 | Sections management (`CAC-A`) scoped via composite `(programme_id, department_id)` & `(semester_id, academic_year_id)` FKs with primary & optional co-in-charge binding (no M1 change via `trg_validate_section_incharge`) | Main Admin, HOD, Overlay Delegate (`manage_sections`/`manage_section_incharges`), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `apps/api/src/structure/academics.{controller,service}.ts`, `apps/web/src/app/incharge/page.tsx`, `apps/web/src/components/institution-structure-panel.tsx` | Two-layer in-charge binding & UI implemented; awaiting `SIGNOFF-M2` | F-M2-03, F-M2-05, M1 `INCHARGE` dept role | `AT-01`, `AT-M2-09`, `AT-M2-R01`, `AT-M2-X01` | `04-m2-structure-delegates.int.spec.ts` (`AT-M2-09` unbound dept INCHARGE = 0 sections, `#32` trigger), `m2-structure.spec.ts` (unbound `/incharge` empty notice + zero axe) | `Q-16`, `Q-17`, `M2-DEC-08` |
| F-M2-07 | Section subgroups (`section_subgroup_configs`: `Batch A`/`Batch B` via `ROLL_RANGE` or `IMPORT_COLUMN`, preserving leading zeros and forbidding A/B overlaps) | Main Admin, HOD, Overlay Delegate (`manage_sections`), In-charge (own sections only), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `packages/domain/src/structure/subgroups.ts`, `packages/domain/src/structure/identifiers.ts`, `apps/api/src/structure/academics.service.ts` | Subgroup parser & RLS implemented; awaiting `SIGNOFF-M2` | F-M2-06 | `AT-M2-10`, `AT-M2-11`, `AT-18` (M4) | `subgroups.test.ts` (3 tests), `04-m2-structure-delegates.int.spec.ts` (`ROLL_RANGE` & `IMPORT_COLUMN`, leading zero `'009'`, overlap rejection `422`) | `Q-16` |
| F-M2-08 | Subjects, offerings & date-bounded `faculty_allocations` (`btree_gist` exclusion per offering; cross-section timetable clashes deferred to M4 slots) | Main Admin, HOD, Overlay Delegate (`manage_subjects_and_offerings`/`manage_allocations`), In-charge (own sections), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `apps/api/src/structure/academics.{controller,service}.ts`, `packages/db/prisma/migrations/20261211000000_m2_structure_transfers_rls/migration.sql` | Subject/offering/allocation workflows implemented; awaiting `SIGNOFF-M2` | F-M2-05, F-M2-06, `btree_gist` | `AT-M2-12`, `AT-M2-13`, `AT-M2-X01` | `04-m2-structure-delegates.int.spec.ts` (`#38`–`#40` triggers, sequential/co-teach/overlap `409`, same-date multi-batch & multi-section `AT-M2-13`) | `Q-16`, `M2-DEC-07` |
| F-M2-09 | Institution-wide (`MAIN_ADMIN`) and department-scoped (`HOD`/`manage_holidays` overlay delegate) date-range holidays with reason & archive | Main Admin, HOD, Overlay Delegate (`manage_holidays`), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `apps/api/src/structure/academics.{controller,service}.ts`, `packages/db/prisma/migrations/20261211000000_m2_structure_transfers_rls/migration.sql` | Holiday API & zero-definer-grant RLS implemented; awaiting `SIGNOFF-M2` | F-M2-03, M1 RBAC | `AT-M2-14`, `AT-M2-D02`, `AT-11` (M4) | `04-m2-structure-delegates.int.spec.ts` (`AT-M2-14` positive inst/dept holidays + cross-dept/`EXAM_CELL` denials), `03-m2-sec-privileges.int.spec.ts` (`0` definer grants on `holidays`) | `Q-09`, `Q-16` |
| F-M2-10 | Normalized `students` (`admission_no`, zero `dept_id`), atomic onboarding RPC `#28`, isolated confidential `student_parent_contacts` (`MAIN_ADMIN`/current `HOD`/current `INCHARGE` only), audited edits (`G-08`) & atomic `student_enrolments` transfers (`G-07`, native unbounded `daterange`) | Main Admin, HOD, Overlay Delegate (`manage_student_profile`/`transfer_student`), In-charge (own section), Student (self), `EXAM_CELL` **DENIED** | M2 | `IMPLEMENTED (Pending SIGNOFF-M2)` | `packages/db/prisma/migrations/20261211000000_m2_structure_transfers_rls/migration.sql`, `apps/api/src/structure/students.{controller,service}.ts`, `scripts/lib/apply-db-hardening.mjs`, `apps/web/src/components/institution-structure-panel.tsx` | Student onboarding, RLS & transfers implemented; awaiting `SIGNOFF-M2` | F-M2-06, M1 Audit/RLS, `btree_gist` | `AT-M2-R01`–`R08`, `AT-M2-U01`–`U09`, `AT-M2-15`, `AT-M2-SEC`, `G-07`, `G-08`, `AT-12` (M4) | `03-m2-sec-privileges.int.spec.ts` (`AT-M2-SEC`: 30 app tables / 31 physical, 41+1 routines, 0 `PUBLIC`/`DELETE`/`TRUNCATE` leaks, `EXAM_CELL` 0 rows across all 18 tables), `05-m2-students-transfers-rls.int.spec.ts` (`#28`–`#31`, `#22`–`#25`, parent RLS, atomic transfer & idempotent replay) | `Q-08`, `Q-12`, `Q-14`, `Q-16`, `M2-DEC-02`, `M2-DEC-04`, `M2-DEC-07`, `M2-DEC-09` |

---

## 3.6 M3: Excel & CSV Import Centre (`PART H.3` — 12%)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M3-01 | Multi-format upload (`.xlsx` primary, `.xls` server conversion, `.csv` UTF-8 + Win-1252 fallback) | In-charge, Main Admin | M3 | `TODO` | — | Upload API, `.xls` converter, encoding detection & fallback parser | M0 StoragePort | AT-02 | None yet | None |
| F-M3-02 | Parser & file hardening (10 MB, 20k rows, 40 sheets, zip-bomb ratio, reject password/macro, strip external links) | System | M3 | `TODO` | — | Pre-parse archive inspector, limit guards, macro/password/link checks | F-M3-01 | NT-04 | None yet | None |
| F-M3-03 | Malware scanner interface & local Windows upload scan integration | System | M3 | `BLOCKED` | — | Define `MalwareScannerPort` (code ready in M3); live Windows scanner `BLOCKED` awaiting owner choice | Owner decision `Q-07` | Security | None yet | **`Q-07` open** |
| F-M3-04 | Sheet picker UI listing visible & hidden sheets (hidden unselected by default) | In-charge, Main Admin | M3 | `TODO` | — | Sheet metadata extractor & picker step | F-M3-01 | AT-02 | None yet | None |
| F-M3-05 | Header-row detection across first 30 rows (handles title banners & merged cells) | System | M3 | `TODO` | — | Pure detector in `packages/domain` + unit tests | F-M3-01 | AT-02 | None yet | None |
| F-M3-06 | Alias dictionary auto-mapping (`BUILD_PLAN` Appendix C) with confidence score & saved templates | In-charge, Main Admin | M3 | `TODO` | — | Normalizer, alias matcher, `ImportMapping` persistence | F-M3-05 | AT-02, D-18 | None yet | None |
| F-M3-07 | Ambiguous column resolution prompt (e.g. `Roll No` vs `Admission No`, never silent) | In-charge, Main Admin | M3 | `TODO` | — | Conflict flag in mapper & interactive confirmation UI | F-M3-06 | AT-02 | None yet | None |
| F-M3-08 | Source-of-truth identity extraction (full name or first+last, roll no, admission no without retyping) | In-charge, Main Admin | M3 | `TODO` | — | Field assembler preserving Unicode & exact spacing | F-M3-06 | AT-02 | None yet | None |
| F-M3-09 | Import validation engine (unique admission/roll, in-file duplicates, E.164 `+91`, email syntax, ambiguous dates, leading zeros) | System | M3 | `TODO` | — | Validator in `packages/domain`, dual-date prompt, text preservation | M2 section schema | AT-03, AT-22 | None yet | None |
| F-M3-10 | Formula cell cached-value reader (warn if missing cache, invent nothing) | System | M3 | `TODO` | — | Cell evaluator inspection & warning flag | F-M3-01 | AT-21 | None yet | None |
| F-M3-11 | Formula-injection protection on import & export (`=`, `+`, `-`, `@` stored as text & flagged) | System | M3 | `TODO` | — | Prefix detector on import + neutralizer utility on export | F-M3-09 | AT-23 | None yet | None |
| F-M3-12 | Import preview & confirmation (new, updated, duplicate, invalid counts + sample rows) | In-charge, Main Admin | M3 | `TODO` | — | Preview API payload & confirmation screen | F-M3-09 | AT-02, AT-03 | None yet | None |
| F-M3-13 | Transactional batch commit (no silent overwrite, updates mapped fields only, never mutates admission no) | System | M3 | `TODO` | — | `ImportJob` / `ImportRow` commit service + invitation queue hook | F-M3-12 | AT-03, NT-03 | None yet | None |
| F-M3-14 | Error workbook download (sheet, row, col, value, problem, suggested fix, original row data) | In-charge, Main Admin | M3 | `TODO` | — | ExcelJS error workbook generator + formula neutralisation | F-M3-09 | AT-03 | None yet | None |
| F-M3-15 | Import idempotency (file hash + mapping + scope), 24h safe rollback, import recovery/cleanup (no duplicates) & history viewer | In-charge, Main Admin | M3 | `TODO` | — | Hash deduplication, resume/cleanup handler without duplicates, attendance-free rollback check, history screen | F-M3-13 | AT-03 | None yet | None |

---

## 3.7 M4: Timetable & Session Generation (`PART H.4` — 10%)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M4-01 | Period templates per shift (label, start/end times, break flag, attendance-eligible flag, effective date) | Main Admin | M4 | `TODO` | — | `PeriodTemplate` API & admin setup UI | M2 institution setup | M4 | None yet | None |
| F-M4-02 | Weekly Monday–Saturday grid per section/subgroup (subject, faculty, room, subgroup, type, validity) | HOD, In-charge | M4 | `TODO` | — | `TimetableEntry` model & accessible grid editor | F-M4-01, M2 offerings | M4 | None yet | None |
| F-M4-03 | Timetable conflict detection (hard blocks: faculty/room/section/subgroup double-book, invalid period; warnings: electives/load/streak) | HOD, In-charge | M4 | `TODO` | — | Pure conflict engine in `packages/domain` + conflict report UI | F-M4-02 | AT-19 | None yet | None |
| F-M4-04 | Timetable version workflow (`Draft -> Validate -> Publish -> Supersede`) with optimistic locking (`TTB_VERSION_STALE`) | HOD, In-charge | M4 | `TODO` | — | `TimetableVersion` state machine, version check, conflict UI | F-M4-03 | AT-20, NT-08 | None yet | None |
| F-M4-05 | Session generation on publish & nightly 30-day lookahead worker job | System | M4 | `TODO` | — | `AttendanceSession` generator, BullMQ nightly scheduler | F-M4-04, Memurai/Worker | AT-04 | None yet | None |
| F-M4-06 | Auto-assignment from published timetable slot faculty (`D-31`) | System | M4 | `TODO` | — | Session creator maps slot `facultyId` only | F-M4-05 | D-31 | None yet | `Q-06` open |
| F-M4-07 | Holiday skip, authorised special sessions, cancellations (`CANCELLED`, denominator-excluded) & future change alerts | HOD, In-charge | M4 | `TODO` | — | Holiday calendar check, special session approval, schedule-change notifications | F-M2-07, F-M4-05 | AT-04, AT-11 | None yet | None |
| F-M4-08 | Faculty substitution assignment (single session or date range, auto-expiring scoped access) | HOD, In-charge | M4 | `TODO` | — | Substitution model, scope resolver check, `/faculty` filter | F-M4-05 | M4 | None yet | None |
| F-M4-09 | Batch-split practical registers (`Batch A` & `Batch B` parallel/sequential, exact subgroup roster) | HOD, In-charge, Faculty | M4 | `TODO` | — | Subgroup session filter + transfer history verification (`AT-12`) | F-M2-05, F-M2-09 | AT-12, AT-18 | None yet | None |
| F-M4-10 | Per-user read-only ICS calendar feed (unguessable token, hourly max refresh) | Faculty, Student | M4 | `TODO` | — | Tokenized `/ics` endpoint & rate/cache headers | F-M4-05 | M4 | None yet | None |

---

## 3.8 M5: Attendance Register, Submission & Offline Drafts (`PART H.5` — 12%)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M5-01 | Faculty home (`/faculty`) ordered today's sessions with status chips & highlighted next session | Faculty, Substitute | M5 | `TODO` | — | `/faculty` page & today-sessions query | M4 sessions | M5 | None yet | Plan blocked by `Q-05` |
| F-M5-02 | One-tap session register sorted by roll number (`360px` mobile-first, `44px` touch targets) | Faculty | M5 | `TODO` | — | `/faculty/sessions/[id]` responsive register UI | F-M5-01 | M5, WCAG 2.2 AA | None yet | Plan blocked by `Q-05` |
| F-M5-03 | `RAPID` (default all-present) & `EXPLICIT` (not-recorded) marking modes with 7 statuses | Faculty | M5 | `TODO` | — | Register initializer & status selector controls | F-M5-02 | AT-30, D-02 | None yet | Plan blocked by `Q-05` |
| F-M5-04 | Locked OD/Excused student rows immune to bulk actions + `Select All`, heading set-all & gated bulk Absent | Faculty | M5 | `TODO` | — | Lock badge display, bulk state reducers, bulk Absent permission check | F-M5-03 | AT-16 | None yet | Plan blocked by `Q-05` |
| F-M5-05 | Keyboard-only register operation (`A` select all, `Space` toggle, arrows navigate, `Enter` remark) | Faculty | M5 | `TODO` | — | Accessible keyboard handlers & focus management not hidden by sticky bars | F-M5-02 | NT-07 | None yet | Plan blocked by `Q-05` |
| F-M5-06 | Sticky summary bar & pre-submit confirmation sheet listing absentees (`NOT_RECORDED` guard) | Faculty | M5 | `TODO` | — | Live ratio calculator, confirmation modal/sheet, exception check | F-M5-03 | AT-05, AT-30 | None yet | Plan blocked by `Q-05` |
| F-M5-07 | 20-second online autosave, atomic submit (`Idempotency-Key`), submission receipt & async job dispatch | Faculty | M5 | `TODO` | — | `POST /api/v1/sessions/{id}/submit`, `ATT_REPLAY` replay receipt, BullMQ trigger | F-M5-06, Postgres, Memurai | AT-05, AT-06, NT-01 | None yet | Plan blocked by `Q-05` |
| F-M5-08 | 60-minute submitter edit window & scheduled lock at 23:59 next working day (`D-12`) | Faculty, System | M5 | `TODO` | — | Edit window guard + audited revisions + BullMQ lock job | F-M5-07 | D-12 | None yet | Plan blocked by `Q-05` |
| F-M5-09 | Missing register detection (+15m grace -> Missing status, faculty/HOD alerts, denominator-excluded) | System, Faculty, HOD | M5 | `TODO` | — | Period-end checker job, dashboard chips, alerts | M4 sessions | AT-13 | None yet | Plan blocked by `Q-05` |
| F-M5-10 | IndexedDB offline cache & reconnect sync with `"Saved on this device, not yet submitted"` banner | Faculty | M5 | `TODO` | — | Service worker/IndexedDB draft store, version-safe sync client | F-M5-07 | AT-26 | None yet | Plan blocked by `Q-05` |

---

## 3.9 M6: Corrections, Leave, On Duty & Period Transitions (`PART H.6` — 8%)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M6-01 | Correction request submission (no change to original record until full approval) | Faculty, In-charge, Student | M6 | `TODO` | — | `CorrectionRequest` schema, request form & API | M5 submitted records | AT-08 | None yet | None |
| F-M6-02 | Two-level correction approval (faculty/in-charge -> HOD, self-approval blocked) -> revision + superseded reports + CORRECTION alert | In-charge, HOD | M6 | `TODO` | — | State machine, `AttendanceRevision` writer, report supersede + email hook | F-M6-01 | AT-08, D-10 | None yet | None |
| F-M6-03 | HOD reopen locked session with mandatory reason & time limit | HOD | M6 | `TODO` | — | Reopen action, audit entry, expiry re-lock | F-M5-08 | M6, D-12 | None yet | None |
| F-M6-04 | Student Leave / On Duty request (event/sports/medical/personal, cancel pending, 7-day retrospective) | Student | M6 | `TODO` | — | `LeaveRequest` API & `/student` form | M4 sessions | M6, D-11 | None yet | None |
| F-M6-05 | Private attachment storage for leave/OD (<=24h signed URLs, medical view restricted to In-charge/HOD/Exam Cell) | Student, In-charge, HOD, Exam Cell | M6 | `TODO` | — | Private bucket/folder adapter, signed-token endpoint, scanner port | F-M6-04, F-M3-03 | Security | None yet | `Q-07` scanner |
| F-M6-06 | Leave / OD verification (In-charge) & approval (HOD / Principal special OD) locking affected sessions to OD | In-charge, HOD, Principal | M6 | `TODO` | — | Approval workflow + automatic OD record lock writer | F-M6-04 | AT-15 | None yet | None |
| F-M6-07 | Period transition detection engine (Mode A default, Mode B configurable, break handling, categories) | System | M6 | `TODO` | — | Pure detector in `packages/domain` + unit tests (Vector 14 & 15) | M5 records | AT-07, Vector 14/15 | None yet | None |
| F-M6-08 | Neutral transition review queue (`"Period transition: review needed"`, context, 4 outcomes, no auto-student notice, 14d repeat report) | In-charge, HOD | M6 | `TODO` | — | Queue UI, outcome logger, correction-trigger action, exception hook | F-M6-07 | AT-07, D-21, D-30 | None yet | `Q-04` label check |

---

## 3.10 M7: Policy Engine, Ratios, Views & Shortage Calculator (`PART H.7` & `PART J` — 13% shared with 3.11 & 3.12)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M7-01 | Versioned attendance policy engine with effective dates (records policy version per figure) | Main Admin, System | M7 | `TODO` | — | `Policy` model, version resolver, admin UI | M2 statuses | AT-28 | None yet | None |
| F-M7-02 | Attendance percentage, status bands (`>=80` / `75-<80` / `<75`) & eligibility bands (`>=75` / `65-<75` / `<65`) | System | M7 | `TODO` | — | Pure functions in `packages/domain`, exact test vectors 1–10 & 16 | F-M7-01 | Vectors 1–10, 16, D-20 | None yet | None |
| F-M7-03 | Shortage calculator (classes needed to reach threshold & classes safely missable) | Student, System | M7 | `TODO` | — | Pure functions in `packages/domain` + UI widget (Vectors 11–13) | F-M7-02 | AT-17, Vectors 11–13 | None yet | None |
| F-M7-04 | Absentee ratio, Present ratio, Period transition ratio & Daily transition ratio (`PART J.5`, `D-29`) | System | M7 | `TODO` | — | Pure calculation functions + unit tests (Vectors 17–18) | F-M6-07 | Vectors 17–18, D-29 | None yet | `Q-04` |
| F-M7-05 | Condonation workflow (student application + docs, HOD & Exam Cell decision & audit) | Student, HOD, Exam Cell | M7 | `TODO` | — | Condonation models, UI screens & decision log | F-M7-02 | AT-28 | None yet | None |
| F-M7-06 | All 15 attendance views & combinable scope/date filters (incl. 14d rolling, 14d teaching days, 1–15 & 16–end halves) | All Authorised Roles | M7 | `TODO` | — | Read-optimized query service, filter state synced with tables/charts/exports | M5 records, M7 engine | D-06, D-26 | None yet | `Q-01` |

---

## 3.11 M7: Real-Data Chart Catalogue (`PART H.7`)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-CHART-01 | Stacked bar: status counts per period (`P1` to `P8`) | Admin, Principal, HOD, In-charge | M7 | `TODO` | — | Chart component + data-table toggle + drill-down | F-M7-06 | AT-41, REAL-01..09 | None yet | None |
| F-CHART-02 | Pie/donut: status split (`Present`, `Absent`, `Late`, `On Duty`, `Excused`, `Left Early`) | Authorised Roles | M7 | `TODO` | — | Chart + metadata + table toggle | F-M7-06 | AT-41 | None yet | None |
| F-CHART-03 | Donut: student bands (`Safe`, `Warning`, `Shortage`) with counts, % & total students in scope | Admin, Principal, HOD, In-charge | M7 | `TODO` | — | Chart + total-in-scope label + table toggle | F-M7-02 | AT-41 | None yet | None |
| F-CHART-04 | Donut: eligibility bands (`Eligible`, `Condonation review`, `Not eligible`) | Admin, Principal, HOD, Exam Cell | M7 | `TODO` | — | Chart + table toggle + drill-down | F-M7-02 | AT-41 | None yet | None |
| F-CHART-05 | Donut: period transition categories for selected range | Principal, HOD, In-charge | M7 | `TODO` | — | Chart + neutral labels + table toggle | F-M6-07 | AT-41 | None yet | None |
| F-CHART-06 | Bar: section ranking by present ratio | Principal, HOD, In-charge | M7 | `TODO` | — | Chart + table toggle + section drill-down | F-M7-04 | AT-41 | None yet | None |
| F-CHART-07 | Bar: department comparison by present ratio and absentee ratio | Principal, Main Admin | M7 | `TODO` | — | Chart + table toggle + dept drill-down | F-M7-04 | AT-41 | None yet | None |
| F-CHART-08 | Bar: subject attendance percentages with `75%` threshold reference line | Student, HOD, In-charge | M7 | `TODO` | — | Chart + 75% line + table toggle | F-M7-02 | AT-41 | None yet | None |
| F-CHART-09 | Line: daily attendance trend (present ratio) | Authorised Roles | M7 | `TODO` | — | Chart + date range + table toggle | F-M7-04 | AT-41 | None yet | None |
| F-CHART-10 | Line: period drop-off (`P1` to `P8` absentee ratio) | Principal, HOD, In-charge | M7 | `TODO` | — | Chart + table toggle | F-M7-04 | AT-41 | None yet | None |
| F-CHART-11 | Line: daily transition ratio over selected range | Principal, HOD, In-charge | M7 | `TODO` | — | Chart + table toggle | F-M7-04 | AT-41 | None yet | None |
| F-CHART-12 | Area: rolling 14-day fortnight trend | Student, HOD, Principal | M7 | `TODO` | — | Chart + calendar/teaching toggle + table | F-M7-06 | AT-41 | None yet | None |
| F-CHART-13 | Heatmap: weekday × period absentee ratio | Principal, HOD, In-charge | M7 | `TODO` | — | Heatmap + ARIA grid/table toggle | F-M7-04 | AT-41 | None yet | None |
| F-CHART-14 | Calendar heatmap: student's attendance days with `P/A/L/OD/E` legend | Student, Authorised Staff | M7 | `TODO` | — | Calendar heatmap + non-colour markers + table | F-M7-06 | AT-41 | None yet | None |
| F-CHART-15 | Bar: faculty submission completion (submitted vs expected) | Principal, HOD, Main Admin | M7 | `TODO` | — | Chart + table toggle + pending drill-down | F-M5-09 | AT-41 | None yet | None |
| F-CHART-16 | Empty state (`"No attendance has been submitted for this range yet."`, no chart drawn) & denominator/refresh wrapper | All Roles | M7 | `TODO` | — | Shared `ChartFrame` component enforcing metadata & empty guard | F-M7-06 | AT-39, REAL-05 | None yet | None |
| F-CHART-17 | Dashboard action lists paired with charts (shortage `<75%` + subjects/needed, not eligible `<65%`, condonation `65-<75%`, daily absentee table + bar, faculty completion list; synced filters & exports) | Admin, Principal, HOD, In-charge, Exam Cell | M7 | `TODO` | — | Synchronized list panels sharing chart filters & export triggers | F-M7-06, F-CHART-16 | AT-37, AT-41 | None yet | None |

---

## 3.12 M7: Role Portals (`PART G` & `PART H.7`)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-PORTAL-01 | Student portal (`/student`): card, shortage banner, fortnight, subject bars, calendar, timetable, requests, "why absent?", PDF/CSV | Student | M7 | `TODO` | — | All student portal pages/views (zero peer or staff notes) | M5, M6, M7 engine | AT-14, AT-17 | None yet | None |
| F-PORTAL-02 | Faculty portal (`/faculty`): today's sessions, register, receipts, own history, corrections, timetable, substitutions, 7d pending/overdue | Faculty, Substitute | M7 (extends M5) | `TODO` | — | History, timetable, substitution & 7-day overdue tabs | M4, M5 | M7 | None yet | None |
| F-PORTAL-03 | In-charge portal (`/incharge`): section overview, roster edits, imports, timetable drafts, transition queue, verifications | Faculty In-charge | M7 (extends M2–M6) | `TODO` | — | Unified `/incharge` dashboard & section workflow hub | M2–M6 | M7 | None yet | None |
| F-PORTAL-04 | HOD portal (`/hod`): dept overview, completion, transition queue, correction/OD approvals, reopen, reports, delegates, shortages, escalation | HOD | M7 | `TODO` | — | Complete `/hod` portal, shortage intervention log & Principal escalation | M2–M7 | M7 | None yet | None |
| F-PORTAL-05 | Principal portal (`/principal`): institution dashboards, dept comparison, trends, eligibility summary, escalations, read-only recipients | Principal | M7 | `TODO` | — | `/principal` dashboard, drill-downs, escalation acknowledgement | M7 analytics | M7 | None yet | None |
| F-PORTAL-06 | Main Admin portal (`/admin`): org/users/roles/academic setup, holidays, periods, statuses, policy, schedules, recipients, imports, audit, delivery, governance, health, flags, branding | Main Admin | M7 (built across M1–M8) | `TODO` | — | Unified `/admin` shell + console pages | M1–M8 | M7 | None yet | None |
| F-PORTAL-07 | Exam Cell portal (`/exam`): eligibility lists, condonation decisions & approved exports (no attendance edit) | Exam Cell | M7 | `TODO` | — | `/exam` routes & export triggers | F-M7-05 | AT-28 | None yet | None |
| F-PORTAL-08 | Auditor portal (`/audit`): read-only audit log explorer & audit exports (MFA required, zero mutations) | Auditor | M7 | `TODO` | — | `/audit` viewer, filter & export UI | F-M1-15 | Security | None yet | None |

---

## 3.13 M8: Workbooks, Exports & Absentee Email Delivery (`PART H.8` — 13% shared with 3.14)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M8-01 | Per-period Excel workbook (`{Dept}_{Sec}_P{p}_{Sub}_{Date}_v{rev}.xlsx`, sheets `00_Summary`..`05_ReadMe`) + checksum & superseded chain | Principal, HOD, Common Mailbox | M8 | `TODO` | — | ExcelJS generator, sheet builders (`04_Audit` HOD/Auditor only), StoragePort save | M5 submit, StoragePort | RCP-06..12, AT-33 | None yet | None |
| F-M8-02 | Daily class workbook (all periods of one section for one day) | HOD, In-charge | M8 | `TODO` | — | ExcelJS generator & schedule trigger | F-M8-01 | M8 | None yet | None |
| F-M8-03 | End-of-day master workbook (`17:00` default / post-last period; `00_ReadMe`..`05_Missing_Registers`) | HOD, Principal | M8 | `TODO` | — | Daily aggregation job & multi-sheet workbook builder | M5 sessions | M8 | None yet | None |
| F-M8-04 | Total class attendance workbook (`00_ReadMe`, `Summary`, `Students`, `Subjects`, `Daily`) | Principal, HOD, Admin | M8 | `TODO` | — | Workbook builder matching dashboard totals exactly | M7 aggregates | AT-37 | None yet | None |
| F-M8-05 | Additional reports (fortnight, monthly, semester, exception, eligibility, condonation, correction history, faculty submission, absentee, breakdowns, delivery) | Authorised Roles | M8 | `TODO` | — | Report generators + UI triggers | M7 views | FR-RPT-10 | None yet | None |
| F-M8-06 | Universal export engine (Excel default, CSV, PDF; `<5k` sync / `>=5k` 24h async link; header block; numeric & `%` types; neutralised text; scope + audit) | All Authorised Roles | M8 | `TODO` | — | Export worker, PDF renderer, formula neutralizer, audit writer, DB-parity tests | M7 filters, F-M3-11 | AT-37, AT-38, AT-41, EXP-01..10 | None yet | None |
| F-M8-07 | Saved recipient settings & 72-hour single-use confirmation (Principal, HOD, Common Report Mailbox `D-28`) | Main Admin, HOD, Recipients | M8 | `TODO` | — | `ReportRecipient` schema, verification token flow, pause/remove/test UI | M0 Mailpit/email port | AT-31, AT-32, D-24, D-28 | None yet | `Q-02`, `Q-03` |
| F-M8-08 | Absentee & transition email composition (frequency settings, `"No absentees"` mail, `<10MB` attachment or sign-in link, no parent contact, `CORRECTION` mail) | Principal, HOD, Common Mailbox | M8 | `TODO` | — | Email templates, frequency dispatcher (submission/slot/daily), correction mailer | F-M8-01, F-M8-07 | AT-33, AT-34, AT-35, AT-36, D-22, D-23, D-27 | None yet | `Q-03`, `Q-10` |
| F-M8-09 | Delivery reliability (idempotent queue, recipient snapshot, 5/6 retries + backoff/jitter, dead-letter, manual retry + reason, bounce alert, <=60s SLA) | Main Admin, HOD, System | M8 | `TODO` | — | BullMQ delivery processor, `DeliveryEvent` log, dashboard & manual retry | Memurai, Worker | AT-10, RCP-17, RCP-19 | None yet | None |

---

## 3.14 M8: Notifications Centre & Data Governance (`PART H.8`)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M8-10 | In-app notification inbox (read/unread) & role/threshold alerts (warning, shortage, missing, decisions, delivery fail) | All Roles | M8 | `TODO` | — | `Notification` schema, inbox drawer/page, event emitters | M5–M8 events | M8 | None yet | None |
| F-M8-11 | Notification adapters (`Email` live SMTP/provider; `SMS` DLT & `WhatsApp` adapters mocked to log in dev) | System / Main Admin | M8 | `TODO` | — | Email provider adapter, mocked dev SMS/WhatsApp adapters (untested in prod until credentials) | `Q-10`, DLT/WA approvals | D-16 | None yet | Real SMS/WA/Email creds pending |
| F-M8-12 | Channel preferences & quiet hours (`21:00`–`07:00` non-urgent; security notifications locked on) | All Roles | M8 | `TODO` | — | `NotificationPreference` settings & scheduler defer check | F-M8-10 | M8 | None yet | None |
| F-M8-13 | Student personal data copy download & personal-data correction request | Student | M8 | `TODO` | — | Data-export generator (permitted fields only) & correction ticket | F-PORTAL-01 | AT-14 | None yet | None |
| F-M8-14 | Data retention job, erasure/anonymisation workflow & automated run report (`D-15`) | Main Admin, System | M8 | `TODO` | — | Scheduled retention worker, anonymizer, `RetentionRun` report | Policy approvals | AT-29, D-15 | None yet | Legal retention confirmation |
| F-M8-15 | Privacy governance: consent notice versioning, admin breach register & legal-hold flag | Main Admin | M8 | `TODO` | — | Consent log, breach register CRUD, legal-hold lock blocking deletion | F-M8-14 | Privacy | None yet | Privacy text pending |

---

## 3.15 M9: Hardening, Load, Accessibility & Launch Readiness (`PART H.9` — 6% + 3% Launch)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-M9-01 | Load test suite (`pnpm load`): 4,000 steady concurrent users, 300 submits/10m, 2x burst, dashboards p95 `<2s`, lists `<1s`, submit `<400ms` | Engineering / QA | M9 | `TODO` | — | `pnpm db:seed:load` (7.2M rows), k6 scripts, latency verification | M1–M8 complete | NT-01, NT-02, NT-03 | None yet | None |
| F-M9-02 | Security hardening & OWASP ASVS 5.0 Level 2 review (CSP, HSTS, CSRF, strict CORS, TLS 1.2+, secret/dep scans, zero PII in logs verified) | Engineering / Security | M9 | `TODO` | — | Header middleware, CSRF tokens, log-masking tests, ASVS checklist report | M1–M8 complete | NT-06, §14 Checklist | None yet | None |
| F-M9-03 | Comprehensive WCAG 2.2 AA accessibility audit (automated `axe` + manual keyboard & screen reader across all core journeys) | Engineering / QA | M9 | `TODO` | — | Full E2E + axe suite across all role portals, manual SR checklist | M1–M8 UI complete | NT-07, WCAG 2.2 AA | M0 E2E home passes axe (0 violations) | None |
| F-M9-04 | Backup & restore drill to clean Windows/cloud environment (`RPO <=15m`, `RTO <=4h`) | Ops / Engineering | M9 | `TODO` | — | WAL archiving / dump procedure & documented timed restore drill | Postgres + Storage | NT-05 | None yet | None |
| F-M9-05 | Production health endpoint mode (returns only `up`/`down` per dependency without internal host detail) | Ops / System | M9 | `TODO` | `apps/api/src/health/*` | `NODE_ENV=production` detail redaction | F-M0-07 | G-10 | None yet | None |
| F-M9-06 | Operational runbooks (9 required: backup/restore, failed import, delivery retry, session reconcile, compromise revoke, rollback, DSR, breach, key rotate) | Ops / Main Admin | M9 | `TODO` | — | Runbook docs under `docs/runbooks/` verified by tabletop/drill | M1–M8 | M9 | None yet | None |
| F-M9-07 | Operational monitoring & alerting definitions (5xx, latency, auth fail, queue depth/age, missing % at 10:30, delivery bounce) | Ops | M9 | `TODO` | — | Structured metrics/alerts configuration | M9 | M9 | None yet | None |
| F-M9-08 | Year-end student promotion & graduation workflow (`G-07`) | Main Admin, HOD | M9 | `TODO` | — | Bulk promotion/graduation wizard with effective-date history | M2 transfers | G-07 | None yet | `Q-08` |
| F-M9-09 | Pilot launch readiness (synthetic pilot dataset, role UAT scripts, feature flags, expand-and-contract check, rollout/30m rollback drill, pentest scope) | Owner, IT, QA | Launch | `TODO` | — | Synthetic UAT pack, pentest scope doc, sign-off checklist | M9 complete & owner inputs | LAUNCH | None yet | Hosting/pentest human inputs |

---

## 3.16 Excluded From Release 1 (`PART H.11` — Out of Scope)

| Feature ID | Description | Role | Milestone | Status | Files or Modules | What is Still Missing | Dependencies | Acceptance IDs | Evidence | Remaining Issues |
|---|---|---|---|---|---|---|---|---|---|---|
| F-OUT-01 | Biometric hardware capture & facial recognition | Out of Scope | Post-MVP | `OUT` | — | Explicitly excluded by `Master Build Prompt v2` Part H.11 & `AGENTS.md` | N/A | — | N/A (`OUT`) | Do not build in R1 |
| F-OUT-02 | Continuous GPS location tracking (one-time geofence check deferred to later release) | Out of Scope | Post-MVP | `OUT` | — | Explicitly excluded by `Master Build Prompt v2` Part H.11 | N/A | — | N/A (`OUT`) | Do not build in R1 |
| F-OUT-03 | QR code and PIN student self check-in | Out of Scope | Post-MVP | `OUT` | — | Explicitly excluded from Release 1 (Part H.11) | N/A | — | N/A (`OUT`) | Do not build in R1 |
| F-OUT-04 | Smart-card / RFID / NFC card readers | Out of Scope | Post-MVP | `OUT` | — | Explicitly excluded from Release 1 (Part H.11) | N/A | — | N/A (`OUT`) | Do not build in R1 |
| F-OUT-05 | Online-class attendance import from Microsoft Teams or Zoom | Out of Scope | Post-MVP | `OUT` | — | Explicitly excluded from Release 1 (Part H.11) | N/A | — | N/A (`OUT`) | Do not build in R1 |
| F-OUT-06 | Guardian portal, endpoints, screens & parent notifications (excluded from Release 1; `AT-27` consent tables/RLS check only in M1) | Out of Scope | Post-MVP | `OUT` | — | Explicitly excluded from Release 1 (UI, HTTP endpoints & notifications off per `D-09` & Part H.11) | Guardian consent policy | AT-27 (M1 DB/RLS check only) | N/A (`OUT`) | Do not build portal/endpoints/alerts in R1 |
| F-OUT-07 | Enterprise Single Sign-On (SAML / OIDC SSO) | Out of Scope | Post-MVP | `OUT` | — | Deferred (`D-14`); Release 1 uses local accounts & OTP | N/A | — | N/A (`OUT`) | Do not build in R1 |
| F-OUT-08 | Bi-directional SIS or institutional ERP synchronisation | Out of Scope | Post-MVP | `OUT` | — | Deferred (`D-16`); Release 1 uses Excel/CSV Import Centre | N/A | — | N/A (`OUT`) | Do not build in R1 |
| F-OUT-09 | Native iOS and Android mobile apps (Release 1 uses Progressive Web App only) | Out of Scope | Post-MVP | `OUT` | — | Native mobile apps excluded (`D-19`, Part H.11) | N/A | — | N/A (`OUT`) | PWA only in R1 |
| F-OUT-10 | Regional Indian-language UI translations (names preserve Unicode; UI is English) | Out of Scope | Post-MVP | `OUT` | — | Multi-language UI localisation deferred (Part H.11) | N/A | — | N/A (`OUT`) | Unicode names supported |
| F-OUT-11 | Faculty and institutional staff attendance tracking | Out of Scope | Post-MVP | `OUT` | — | Student academic session attendance only in Release 1 | N/A | — | N/A (`OUT`) | Do not build in R1 |
| F-OUT-12 | Payroll, fees, examinations, learning content (LMS), library, hostel & transport modules | Out of Scope | Never / Post-MVP | `OUT` | — | Non-attendance ERP modules excluded (Part H.11) | N/A | — | N/A (`OUT`) | Do not build in R1 |
| F-OUT-13 | Automatic `"bunker"` labels and any automatic disciplinary action from computed signals | Never | Policy Rule | `OUT` | — | Prohibited by `AGENTS.md`, `D-21`, `D-30` & Part H.11 (review queues only) | N/A | — | N/A (`OUT`) | Never implement |
| F-OUT-14 | Automatic absence marking derived from an unsubmitted / missing register | Never | Policy Rule | `OUT` | — | Prohibited by `AGENTS.md` & Part H.11 (Missing is excluded from denominator) | N/A | AT-13 | N/A (`OUT`) | Never implement |

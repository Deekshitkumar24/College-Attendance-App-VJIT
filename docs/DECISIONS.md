# DECISIONS.md

Log every decision here: architecture decision records (ADRs), default decisions in use, and dependency justifications.

Status values: `DEFAULT, not yet confirmed` | `CONFIRMED` | `SUPERSEDED`.

## Owner constraints
- **No Docker, Docker Compose, containers, or Testcontainers** anywhere in the project, its scripts, CI, or documentation (owner instruction, 9 December 2026). See `BUILD_PLAN.md` section 17.6.

---

## Default decisions in use (`BUILD_PLAN.md` §13 & `ADDENDUM_01.md` §7)

| ID | Decision | Default used now | Status |
|---|---|---|---|
| D-01 | Department structure | Department is the unit; one HOD per department; delegates allowed | DEFAULT, not yet confirmed |
| D-02 | Marking mode | RAPID with confirmation; EXPLICIT available as a setting | DEFAULT, not yet confirmed |
| D-03 | Denominator | Per subject, counting sessions; credit weighting off | DEFAULT, not yet confirmed |
| D-04 | Status weights | Late 1.0; Left early 1.0; OD attended; Excused excluded | DEFAULT, not yet confirmed |
| D-05 | Student identifier | Admission number is the unique key; roll number is the section label | DEFAULT, not yet confirmed |
| D-06 | Fortnight | 14 calendar days; toggle to 14 teaching days | DEFAULT, not yet confirmed |
| D-07 | Principal reporting | Superseded by D-22 (Addendum 01): email on every submission | SUPERSEDED by D-22 |
| D-08 | Named transition lists | HOD and in-charge receive names; Principal sees counts with a link | DEFAULT, not yet confirmed |
| D-09 | Parent alerts | Off until policy and consent are approved | DEFAULT, not yet confirmed |
| D-10 | Correction approval | Faculty first; HOD second | DEFAULT, not yet confirmed |
| D-11 | Leave treatment | OD counts as attended; medical leave is excused | DEFAULT, not yet confirmed |
| D-12 | Lock and reopen | Lock at 23:59 on the next working day; HOD reopens with a reason | DEFAULT, not yet confirmed |
| D-13 | Hosting | India-region managed cloud (non-container host processes) | DEFAULT, not yet confirmed |
| D-14 | Identity | Local accounts with invitation and one-time codes; SSO later | DEFAULT, not yet confirmed |
| D-15 | Retention | `BUILD_PLAN.md` section 17.3 proposals | DEFAULT, not yet confirmed |
| D-16 | Integrations | Email, SMS (DLT), WhatsApp adapters; no ERP sync in release 1 | DEFAULT, not yet confirmed |
| D-17 | Scale | `BUILD_PLAN.md` sections 2 and 3 figures (~8,260 accounts, 7,500 students) | DEFAULT, not yet confirmed |
| D-18 | Excel template | `BUILD_PLAN.md` section 7 alias dictionary | DEFAULT, not yet confirmed |
| D-19 | Mobile approach | Progressive web app | DEFAULT, not yet confirmed |
| D-20 | Eligibility bands | Eligible at 75; condonation review 65 to 74.99; not eligible below 65 | DEFAULT, not yet confirmed |
| D-21 | Transition wording | "Period transition: review needed" | DEFAULT, not yet confirmed |
| D-22 | Absentee email frequency | Every submission, for the Principal and the HOD | DEFAULT, not yet confirmed |
| D-23 | Zero-absentee submissions | Send "No absentees" email | DEFAULT, not yet confirmed |
| D-24 | Recipient confirmation | Required before first send | DEFAULT, not yet confirmed |
| D-25 | Default export format | Excel | DEFAULT, not yet confirmed |
| D-26 | Fortnight halves | 1st to 15th and 16th to month-end | DEFAULT, not yet confirmed |
| D-27 | Absentee email content | Roll number and full name; no parent contact | DEFAULT, not yet confirmed |
| D-28 | Common report mailbox | Receives every period report for its scope; content matches Principal email (absentee table with roll numbers and names, no parent contact) unless owner chooses "counts only" before M8 | DEFAULT, not yet confirmed |
| D-29 | Transition and absentee ratios | Defined per `Master Build Prompt v2` Part J.5 (`Ab / Total strength × 100`, transition exceptions / prior present × 100) | DEFAULT, not yet confirmed |
| D-30 | Transition ratio label | Interface label is "Period transition ratio" (not "bunk ratio"), aligned with `D-21` | DEFAULT, not yet confirmed |
| D-31 | Auto-assignment | At publish, each generated session is assigned to the faculty named in its timetable slot; no other automatic assignment | DEFAULT, not yet confirmed |
| G-01 | Forgot password | Single-use reset link valid for 30 minutes; revokes all user sessions (`M1`) | DEFAULT, not yet confirmed |
| G-02 | First Main Admin | One-time setup command (`npm run admin:bootstrap`), disabled after first admin (`M1`) | DEFAULT, not yet confirmed |
| G-03 | MFA recovery codes | Ten single-use hashed recovery codes shown once at enrolment (`M1`) | DEFAULT, not yet confirmed |
| G-04 | Role switcher | Header role switcher for multi-role accounts (`M1`) | DEFAULT, not yet confirmed |
| G-05 | "Auto-generated response" | Automatic submission receipts, absentee emails, and generated workbooks (`Q-05` blocks `PLAN-M5`) | DEFAULT, not yet confirmed |
| G-06 | Student one-time code | 6-digit OTP via email (10 min expiry, max 5 attempts) until SMS DLT templates approved (`M1`) | DEFAULT, not yet confirmed |
| G-07 | Promotion and graduation | Transfers in `M2`; year-end promotion deferred to `M9` unless owner asks earlier (`Q-08`) | DEFAULT, not yet confirmed |
| G-08 | Student profile edits | In-charge may edit name, roll no, contact and parent fields with audit (`M2`) | DEFAULT, not yet confirmed |
| G-09 | Attendance statuses | Statuses configurable from `M2`; full versioned policy screen in `M7` | DEFAULT, not yet confirmed |
| G-10 | Production health endpoint | Production `/api/v1/health` exposes only `up` / `down` per dependency (`M9`) | DEFAULT, not yet confirmed |

---

## Dependency justifications (pinned from npm registry on 9 December 2026)

| Package | Version | Reason |
|---|---|---|
| `turbo` | `2.11.14` | Monorepo task orchestration for build, typecheck, test, and dev pipelines. |
| `typescript-v7` (`npm:typescript`) | `7.0.2` | Native Go TypeScript 7 compiler (`tsc`) used for `typecheck` and package builds. |
| `typescript` (`npm:typescript`) | `6.0.3` | TypeScript 6 compatibility alias required by ESLint (`typescript-eslint`), `@nestjs/cli`, and `@nestjs/swagger` until TS 7.1 restores programmatic compiler APIs. |
| `@types/node` | `26.6.11` | Node.js TypeScript definitions. |
| `eslint` | `10.16.0` | JavaScript/TypeScript static linting across the monorepo. |
| `@eslint/js` | `10.0.1` | Core ESLint recommended JavaScript rules. |
| `typescript-eslint` | `8.75.0` | Strict TypeScript lint rules (forbidding unexplained `any` and unused vars). |
| `prettier` | `3.10.2` | Consistent code formatting checks. |
| `tsx` | `4.23.15` | TypeScript execution runner for worker dev mode and seed script. |
| `dotenv` | `18.0.10` | Loads `.env` configuration for scripts, API, worker, and Prisma CLI. |
| `vitest` | `5.1.2` | Unit and integration test runner across packages and apps. |
| `zod` | `4.6.7` | Shared runtime schema validation and TypeScript type inference in `packages/shared` and `apps/api`. |
| `prisma` | `7.10.1` | Latest stable Prisma 7.x CLI and schema engine (explicitly avoiding `8.0.0-rc.42`). |
| `@prisma/client` | `7.10.1` | Prisma 7 generated database client for PostgreSQL 16. |
| `@prisma/adapter-pg` | `7.10.1` | Prisma 7 PostgreSQL driver adapter using `pg`. |
| `pg` | `8.23.1` | PostgreSQL client driver for Prisma adapter and migration/test scripts. |
| `@types/pg` | `8.23.1` | TypeScript definitions for `pg`. |
| `@nestjs/core` | `12.6.3` | NestJS 12 core framework for `apps/api`. |
| `@nestjs/common` | `12.6.3` | NestJS 12 HTTP controllers, DI, and common decorators. |
| `@nestjs/platform-express` | `12.6.3` | NestJS 12 Express HTTP adapter. |
| `@nestjs/testing` | `12.6.3` | NestJS testing utilities for `apps/api` integration tests. |
| `@types/express` | `5.0.6` | Express 5 TypeScript types for typed Request/Response middleware in `apps/api`. |
| `@nestjs/swagger` | `12.1.3` | OpenAPI specification generation from NestJS controllers. |
| `@nestjs/cli` | `12.0.15` | NestJS 12 build and dev CLI. |
| `reflect-metadata` | `0.2.2` | Decorator metadata runtime required by NestJS. |
| `rxjs` | `7.8.2` | Reactive streams peer dependency required by NestJS. |
| `ioredis` | `6.1.1` | Redis/Memurai client for health probes and BullMQ worker connections. |
| `bullmq` | `6.7.13` | Redis-backed background job queue for `apps/worker`. |
| `supertest` | `7.3.2` | HTTP integration testing for `apps/api` against `attendpro_test`. |
| `@types/supertest` | `7.2.1` | TypeScript definitions for Supertest. |
| `next` | `16.5.1` | Next.js App Router frontend framework for `apps/web`. |
| `react` / `react-dom` | `19.3.1` | React 19 UI runtime for `apps/web`. |
| `@types/react` / `@types/react-dom` | `19.3.3` / `19.3.0` | TypeScript definitions for React 19. |
| `tailwindcss` / `@tailwindcss/postcss` | `4.3.5` | Utility-first styling with CSS tokens and reduced-motion support. |
| `@radix-ui/react-slot` | `1.5.3` | Accessible primitive foundation for `apps/web`. |
| `lucide-react` | `1.89.0` | Crisp status and UI icons paired with text labels. |
| `eslint-config-next` | `16.5.1` | Next.js ESLint preset reference. |
| `@playwright/test` | `1.65.2` | End-to-end browser testing for `apps/web`. |
| `@axe-core/playwright` | `4.14.1` | Automated WCAG 2.2 AA accessibility verification in Playwright. |
| `argon2` | `0.45.2` | Argon2id password hashing for API auth and `admin:bootstrap` CLI. |
| `otpauth` | `9.6.0` | RFC 6238 TOTP MFA token generation and verification. |
| `qrcode` / `@types/qrcode` | `1.5.4` / `1.5.6` | QR data-URL generation for TOTP MFA enrolment. |
| `nodemailer` / `@types/nodemailer` | `10.6.6` / `8.0.2` | SMTP email delivery adapter targeting Mailpit in development. |
| `cookie-parser` / `@types/cookie-parser` | `1.4.7` / `1.4.10` | HttpOnly cookie parsing middleware for NestJS Express sessions. |
| `exceljs` | `4.4.0` | Workbook `.xlsx` cell/sheet reading and M3 error-workbook Excel generation (`AGENTS.md`). |
| `jszip` | `3.10.2` | Pre-parse OOXML ZIP archive-bomb, `vbaProject.bin` macro, and external-link inspection before ExcelJS opens workbooks (`M3`). |
| `@types/multer` | `2.3.0` | TypeScript definitions for Express multipart file upload middleware in `apps/api` (`M3`). |

---

## ADRs

### ADR-001: Native Windows Local Services & Local Folder Storage (No Docker)
- **Date:** 2026-12-09
- **Status:** CONFIRMED (Owner requirement)
- **Context:** The owner ruled out Docker, Docker Compose, containers, and Testcontainers. MinIO community images were also withdrawn in October 2025 and the repository archived in April 2026 (`BUILD_PLAN.md` §17.5).
- **Decision:** Run all local development dependencies natively on Windows: PostgreSQL 16 at `C:\Program Files\PostgreSQL\16`, Memurai Developer (Redis 7-compatible Windows service), standalone Mailpit binary resolved via `MAILPIT_PATH` or `PATH`, and `.local-storage/` behind `StoragePort` (`LocalStorageAdapter`). Staging and production will use S3-compatible object storage through the same `StoragePort` interface.
- **Consequences:** `pnpm services:check` verifies each native dependency without installing or starting anything, and reports clear remediation steps if Memurai or Mailpit is not yet installed.

### ADR-002: TypeScript 7.0.2 for `tsc` Checks with TypeScript 6.0.3 Compatibility Alias
- **Date:** 2026-12-09
- **Status:** DEFAULT, not yet confirmed (technical necessity; awaiting owner confirmation)
- **Context:** Installing `typescript@7.0.2` alone caused two verified failures:
  1. `pnpm --filter @attendpro/api build` (`nest build`): `Error: The installed TypeScript version (7.0.2) does not expose the programmatic compiler API that the Nest CLI requires. TypeScript 7.0 ships the "tsc" executable only; the compiler API is expected to return in 7.1.`
  2. `pnpm lint` (`eslint .`): `Error: typescript-eslint does not support TS 7.0. Please see https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0 to run typescript-eslint using the TS 6 API.`
- **Decision:** Keep `typescript-v7` (`npm:typescript@7.0.2`) for all `tsc` typechecking (`scripts/tsc7.mjs`) and package builds, and alias `typescript` to `npm:typescript@6.0.3` at root, `apps/api`, and `apps/web` so `typescript-eslint`, `@nestjs/cli`, `@nestjs/swagger`, and Next.js have the TypeScript 6 programmatic compiler API. Revisit when TypeScript 7.1 stabilizes the compiler API.
- **Consequences:** All `typecheck` scripts enforce TypeScript 7 strictness while ESLint and NestJS CLI build cleanly.

### ADR-003: CI Platform — GitHub Actions with Native Runner Services
- **Date:** 2026-12-09
- **Status:** CONFIRMED (Owner confirmed on 2026-12-09: `"ADR-001 and ADR-003 CONFIRMED (owner confirmed)"`)
- **Context:** CI must verify `GUARD-01`, `GUARD-02`, lint, typecheck, build, migrations, unit tests, integration tests, and E2E tests without Docker or `services:` blocks (`BUILD_PLAN.md` §17.6).
- **Decision:** Use **GitHub Actions** (`.github/workflows/ci.yml`) installing PostgreSQL and Redis natively on `ubuntu-latest` (Ubuntu 26.04 `resolute`) via `apt-get`, plus a `windows-latest` job executing native Windows PowerShell (`pwsh`) guard, lint, typecheck, build, and unit tests.
- **Verification Evidence:**
  - Repository: `https://github.com/Deekshitkumar24/College-Attendance-App-VJIT`
  - Baseline CI Run: ID `48285004072` (`https://github.com/Deekshitkumar24/College-Attendance-App-VJIT/actions/runs/48285004072`), branch `main`, commit `b12aef75df6a98d4fa9831b61b561f18aadbacda` -> `completed` / `success`
  - Latest M0 Closure Run: ID `48307518541` (`https://github.com/Deekshitkumar24/College-Attendance-App-VJIT/actions/runs/48307518541`), branch `main`, commit `b55955ca2e8fa7986f1a222056d6f61428b4e09f` -> `completed` / `success`
- **Consequences:** Zero container dependencies in CI; matches Windows local development scripts.

### ADR-004: Prisma 7.10.1 Stable and Non-Owner Application Role (`attendpro_app`)
- **Date:** 2026-12-09
- **Status:** DEFAULT, not yet confirmed (technical necessity; awaiting owner confirmation)
- **Context:** The npm `latest` tag for `prisma` currently resolves to `8.0.0-rc.42` (a release candidate), while `AGENTS.md` requires a non-owner database role so PostgreSQL RLS applies.
- **Decision:** Pin `prisma`, `@prisma/client`, and `@prisma/adapter-pg` to `7.10.1` (latest stable 7.x). `scripts/db-migrate.mjs` and `scripts/test-int.mjs` apply migrations as the admin role and grant table privileges to the non-owner `attendpro_app` role (`NOBYPASSRLS`) used by `DATABASE_URL` and `TEST_DATABASE_URL`.
- **Consequences:** RLS policies added in M1 will automatically apply to all application and integration test queries.

### ADR-005: Hosting Decision (`D-13`)
- **Date:** 2026-12-09
- **Status:** DEFAULT, not yet confirmed
- **Context:** `BUILD_PLAN.md` section 18 lists the hosting account and region decision (`D-13`) as needed by M0.
- **Decision:** Record `D-13` provisionally as India-region managed cloud running non-container Node processes with managed PostgreSQL 16, managed Redis 7, and S3-compatible object storage (`BUILD_PLAN.md` §17.1).
- **Consequences:** Ready for staging/production provisioning once the Head of IT confirms the cloud account and provider.

---

## Proposed Rate Limits (`PLAN-M1` — Pending Owner Confirmation)

| Control | Proposed Limit | Purpose | Status |
|---|---|---|---|
| **Per-account rate limit** | `10 requests per 15 minutes per account` | Sign-in and MFA brute-force protection (`SRS §11.6`) | `PROPOSED, NOT YET CONFIRMED` |
| **Per-IP ceiling** | `100 requests per 15 minutes per IP` | Generous campus-NAT IP ceiling avoiding whole-department lockouts (`BUILD_PLAN.md` §3, `SRS §11.6`) | `PROPOSED, NOT YET CONFIRMED` |

### Milestone M1 Approval Record (`PLAN-M1`)
- **Date:** 2026-12-10
- **Status:** `CONFIRMED` (`"I explicitly approve PLAN-M1."` — authorises branch `m1-accounts` and M1 build within approved scope only; does **not** confirm `D-14`, proposed rate limits, `attendpro_rls_definer`/bootstrap design, `G-01`–`G-04`, `G-06`, `ADR-002`, or `ADR-004`).

### Dedicated RLS Function-Owner & Bootstrap Challenge Design (`attendpro_rls_definer` / `admin_bootstrap_challenges`)
- **Status:** `PROPOSED, NOT YET CONFIRMED`
- **Summary:** Dedicated `NOLOGIN NOSUPERUSER BYPASSRLS` function owner (`attendpro_rls_definer`), `REVOKE CREATE ON SCHEMA public` + `REVOKE TEMP ON DATABASE` for untrusted roles, out-of-band 256-bit SHA-256 `admin_bootstrap_challenges` with return-based non-rollback rejection persistence, and documented `withRlsContext()` GUC trust boundary. See `docs/M1_SCHEMA_DESIGN.md`.

---

## Proposed M2 Architecture & Policy Defaults (`PLAN-M2` — Pending Owner Confirmation)

Every M2 item below retains status `PROPOSED, NOT YET CONFIRMED` / `DEFAULT, not yet confirmed` until explicitly approved by the owner.

| ID | Topic | Proposed Default / Design | Impact if Changed / Unconfirmed | Status |
|---|---|---|---|---|
| **M2-DEC-01** | Overlay delegate identity, shared M1 permission scoping, ceiling & independent expiry audit TX (`C1`) | Proposed M2 `department_delegates` table (`faculty`/`incharge` overlay under Option A — zero M1 `Role` enum change, zero `app.active_role = 'DELEGATE_HOD'`, inclusive UTC `valid_to`, max `180` inclusive calendar days `valid_to <= valid_from + 179`, column-restricted `UPDATE (revoked_at, revoked_by_id, revoke_reason)`, `#41` `trg_validate_delegate_grant`, expiry audited in separate committed `tx_expiry` pre-`403`). Closed 9-capability allowlist maps many-to-one onto 4 coarse M1 permissions (`ORG_TERM_WRITE`, `ORG_SECTION_WRITE`, `ROLE_ASSIGNMENT_WRITE`, `ORG_DEPARTMENT_READ`; `manage_section_incharges` would require **both** live HOD `ROLE_ASSIGNMENT_WRITE` and `ORG_SECTION_WRITE` ceilings), paired with independent `@RequireDelegateCapability` + `app_caller_has_delegate_capability`. Approach B (`DELEGATE_HOD` enum) remains deferred (`Q-11`). | Choosing Approach B would need a separately authorized additive update to M1's `Role` enum, `PERMISSION_MATRIX`, and login redirect rules. | `PROPOSED, NOT YET CONFIRMED` |
| **M2-DEC-02** | Normalized `students`, atomic onboarding RPC `#28` & confidential contact isolation (`B1`, `D1`, Issues A/B/E) | Proposed `student_enrolments` (`roll_no_in_section` TEXT preserving leading zeros) instead of `enrollments`; omit `students.department_id`, `students.dept_id`, and `students.roll_no`; restrict direct `INSERT INTO public.students` to `MAIN_ADMIN` and onboard `HOD`/delegate students atomically via `app_create_student_with_initial_enrolment` (deriving dept from `sections`); column-restrict `students` `UPDATE` (omitting `admission_no`); isolate `parent_name`/`parent_phone` in `student_parent_contacts` (`MAIN_ADMIN`, current `HOD`, current `INCHARGE` only); bind `(student_id, student_user_id)` via `UNIQUE (id, user_id)` + `#29`/`#30`/`#31` triggers; apply `LOWER(BTRIM(admission_no))` CI uniqueness and native unbounded `daterange(effective_from, effective_to, '[)')` (`Q-12`). | Broadening parent-contact visibility or allowing direct non-admin `INSERT INTO students` would change M2 RLS, RPCs, and column grants before migration. | `PROPOSED, NOT YET CONFIRMED` |
| **M2-DEC-03** | Active primary HOD singleton, UTC date parity & append-only history (`G1`, Issue C) | Proposed concurrency-safe `department_hod_pointers` (`department_id` PK, `ACTIVE`/`VACANT`) FK-linked to `role_assignments(id)` with UTC-projected `valid_from`/`valid_to` (`valid_to >= valid_from`) and `assigned_at`, validated against live M1 `TIMESTAMPTZ` `role_assignments`; zero trust on stale pointers; strictly `SELECT, INSERT` `department_hod_histories` under `FOR UPDATE` department lock. | Switching away from singleton pointer table still requires `FOR UPDATE` locking and `btree_gist` exclusion. | `PROPOSED, NOT YET CONFIRMED` |
| **M2-DEC-04** | Sensitive student read audit boundary (`H2`) | Proposed audit of `student.profile_viewed` and `student.history_viewed` strictly once inside detail service methods (`GET /students/:id`, `GET /students/:id/enrolments`) only when `rowCount === 1`, without middleware duplication or logging field/parent values (`Q-14`); bulk section roster listings emit zero per-student read audit noise. | Adjusting scope of read auditing is backward-compatible at API layer without schema changes. | `PROPOSED, NOT YET CONFIRMED` |
| **M2-DEC-05** | Provisional UTC calendar cutoff & contiguous status versioning (`E3`, `F1`–`F5`) | Proposed keeping `institution_profiles.timezone` `NULL` until `Q-09` is confirmed while evaluating explicit session-independent UTC dates via **`(pg_catalog.timezone('UTC', pg_catalog.now()))::date`**. Establish 7 baseline open-ended `attendance_status_definitions` rows in `pnpm institution:init`; restrict `attendpro_app` to `UPDATE (effective_to)`; lock forward tail (`pg_advisory_xact_lock` + `FOR UPDATE`), enforce 9-column + `NOT_RECORDED` immutability (`#35`) and deferred `FOR EACH ROW` `CONSTRAINT TRIGGER` contiguity (`#36`); `422` on pre-baseline dates (`Q-13` `ROUND(..., 2)` half-up, `"N/A"` zero-denom). | Confirming `Q-09` switches calendar cutoffs to institution-local date without schema rewrite; changing `Q-13` changes domain rounding only. | `PROPOSED, NOT YET CONFIRMED` |
| **M2-DEC-06** | Institution logo upload boundary (`StoragePort`, Issue H) | Existing `StoragePort` exposes only `driverName()` and `checkHealth()`. Preserve M0/M1 unmodified: keep `institution_profiles.logo_storage_key` `NULL` and mark institution logo upload **`BLOCKED / DEFERRED`** pending a separately authorized `StoragePort` extension (`putObject`/`getObject`/`deleteObject`) and owner-supplied max file size / format rules in **`Q-15`** (zero invented size cap). | Logo upload remains inactive until separate `StoragePort` extension and **`Q-15`** limits are approved. | `PROPOSED, NOT YET CONFIRMED` |
| **M2-DEC-07** | Core `btree_gist` extension requirement (`§4.1`) | Proposed enabling PostgreSQL 16's core contrib extension `btree_gist` (`v1.7`, `trusted = true` on native Windows PG16 & Ubuntu CI, zero Docker/containers) prior to M2 tables to enforce the `5` GiST date-range exclusion constraints (`excl_status_code_no_overlap`, `excl_delegate_active_overlap`, `excl_faculty_alloc_primary_overlap`, `excl_enrolment_student_no_overlap`, `excl_enrolment_section_roll_no_overlap`). | Rejecting `btree_gist` would require replacing PostgreSQL native overlap exclusion constraints before M2 migration. | `PROPOSED, NOT YET CONFIRMED` |
| **M2-DEC-08** | No-M1-change two-layer section in-charge binding (`Q-17`, `Blocker 1`) | Proposed two-layer assignment model without modifying M1 `role_assignments` writes, grants, or policies (`Q-17`): users hold an active M1 `DEPARTMENT`-scoped `'INCHARGE'` role via M1 `/users`, and M2 binds section ownership in `sections.primary_incharge_id`/`co_incharge_id` validated by `#32` `trg_validate_section_incharge` and section-isolated via `#20` `app_caller_section_ids()`. | Rejecting two-layer binding in favor of single-step automatic M1 `SECTION`-scoped `RoleAssignment` sync requires explicit owner approval (`Q-17`) for an additive M1 `role_assignments` grant/policy change. | `PROPOSED, NOT YET CONFIRMED` |
| **M2-DEC-09** | `26`-routine M2 `attendpro_rls_definer` SQL grants & `18`-table least-privilege baseline (`Blocker 3`, `AT-M2-SEC`) | Proposed explicit minimal table/column SQL grants for `attendpro_rls_definer` across all `26` M2 `SECURITY DEFINER` routines (`#16`–`#41`: `13` callable, `13` trigger-only with `EXECUTE` revoked from `PUBLIC` & `attendpro_app`) honoring PostgreSQL's rule that `BYPASSRLS` does not bypass table/column `GRANT`s, paired with `0` `DELETE`/`TRUNCATE` grants across all `18` M2 tables (`30` total application tables / `31` physical tables including `_prisma_migrations`). | Altering any helper or trigger scope requires re-auditing exact table/column `GRANT` and `REVOKE` statements against `AT-M2-SEC`. | `PROPOSED, NOT YET CONFIRMED` |

---

## Known issues

| ID | Severity | Area | Description | Why it is safe for now | Target |
|---|---|---|---|---|---|
| KI-001 | **S4** (Low) | `pnpm install` / ESLint peer dependency | `apps/web` depends on `eslint-config-next@16.5.1`, which declares peer `eslint@^2 \|\| ^3 \|\| ^4 \|\| ^5 \|\| ^6 \|\| ^7 \|\| ^8 \|\| ^9`, while the root workspace installs `eslint@10.16.0` (causing an unmet peer-dependency warning during `pnpm install`). | Root `eslint.config.mjs` uses ESLint 10 flat config with `@eslint/js@10.0.1` and `typescript-eslint@8.75.0` directly rather than loading `eslint-config-next`. `pnpm lint` passes across all workspaces with exit code `0` and zero lint errors or warnings. Revisit if `eslint-config-next` adds `eslint@^10` support or Next-specific lint rules are imported later. | Track post-M0 |


---

### Milestone M3 Planning Approval Record (`PLAN-M3`)
- **Date:** 2026-12-11
- **Status:** **`PLAN-M3 APPROVED`** *(Owner planning approval and documentation closure only — does **not** authorize creating `m3-import`, committing, pushing, or starting M3 implementation; does **not** confirm `M3-DEC-01`–`M3-DEC-11`, `Q-07`, `Q-15`, `D-15`, or any existing `OPEN`, `DEFAULT`, or `PROPOSED` decision).*
- **Scope:** Authorizes the reconciled 4-table additive M3 schema (`import_jobs`, `import_rows`, `import_mappings`, `import_commit_key_history`), 10 `SECURITY DEFINER` routines (`#42`–`#51`), fail-closed `MalwareScannerPort` contract (`Q-07` `OPEN`), import-only `StoragePort` scope (`Q-15` `OPEN`), `(303) ≺ (301)` + sorted `FOREACH` lock protocol (with M2/M3 cross-milestone lock-order inspection/testing explicitly pending), and `AT-M3-01`–`AT-M3-21` acceptance criteria as recorded in [docs/M3_PLAN.md](file:///e:/collegeattendance/antigravity-attendance/docs/M3_PLAN.md) and [docs/M3_SCHEMA_DESIGN.md](file:///e:/collegeattendance/antigravity-attendance/docs/M3_SCHEMA_DESIGN.md).

## Proposed M3 Architecture & Policy Defaults (`PLAN-M3` — Pending Owner Confirmation)

Every M3 item below retains status `PROPOSED, NOT YET CONFIRMED` / `DEFAULT, not yet confirmed` until explicitly confirmed by the owner.

| ID | Topic | Proposed Default / Design | Status |
|---|---|---|---|
| **M3-DEC-01** | Import-only `StoragePort` extension | Extend `StoragePort` (`putObject`/`getObject`/`deleteObject`) and `LocalStorageAdapter` strictly for import uploads, temporary converted `.xlsx` files, and error workbooks; keep institution logo upload deferred (`Q-15`). | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-02** | Fail-closed `MalwareScannerPort` (`Q-07`) | Require configured, healthy `MalwareScannerPort` in production before parsing, LibreOffice conversion, or commit; fail closed otherwise; production scanner engine remains unselected (`Q-07`). | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-03** | Student-roster-only scope | Limit M3 to student roster imports; defer optional columns (`parent_email`, `admission_year`, `subgroup_code`) and faculty/subject imports. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-04** | Preserved M2 identifiers (`Q-12`) | Preserve trimmed, case-preserving identifiers with leading zeros and existing M2 case-insensitive uniqueness; zero M2 DB modifications. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-05** | `MAIN_ADMIN`-only opt-in invitations | Commit students/enrolments independently of `users`; invitations require explicit `MAIN_ADMIN` opt-in via M1 `UsersService` + `#49` inside `tx_invite` before email dispatch. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-06** | Headless LibreOffice `.xls` conversion & re-validation | Convert `.xls` strictly via configured headless LibreOffice binary after raw scan; verify `converted_xlsx_sha256` + full OOXML security gates before parsing; zero fallback parsers. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-07** | Whole-job rollback & `TX-A`/`TX-B` conflict durability | Roll back atomically in `TX-A` (`#50`); abort zero-write via `RollbackConflictAbortSentinel` on conflict and persist deduplicated `import.rollback_conflict` in `TX-B` (`409`). | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-08** | Operational TTLs, lifetime scan caps & internal `PARTIAL_FINALIZED` | Preserve `D-15` (`DEFAULT`: 90-day import files, 7-year audit logs); apply `24h` rollback window, `24h` `SCAN_RETRY_EXHAUSTED` window (`<=5` lifetime auto, `<=2` lifetime manual from `SCAN_RETRY_EXHAUSTED` only), `7d` uncommitted `staging_expires_at` (`validated_at + 7d` on `VALIDATED`), and immutable `7d` `commit_recovery_started_at + 7d` ceiling finalizing `PARTIAL_FAILED -> PARTIAL_FINALIZED` internally. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-09** | `250`-row configurable commit batching | Execute M3 commit batches at `250` rows as initial benchmarkable baseline. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-10** | Strict linked-account rollback protection | Apply Policy Choice 1 uniformly to `APPLIED_CREATE` and `APPLIED_UPDATE`: rereading `students.user_id IS NOT NULL` under `FOR UPDATE` (or any `invited_user_id IS NOT NULL`) aborts whole-job rollback `409` + `TX-B` conflict audit with zero academic-column exceptions. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-11** | Active reservation (`7d`) vs. permanent `import_commit_key_history` | Reserve `commit_key_reserved = true` for `7 days` (`commit_key_expires_at`) on `COMPLETED` for idempotent `200 OK` replays; enforce race-safe global key ownership forever via `import_commit_key_history` `PRIMARY KEY` + `(303)` (`#47`), blocking stale cross-job reuse (`409`). | `PROPOSED, NOT YET CONFIRMED` |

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

## Known issues

| ID | Severity | Area | Description | Why it is safe for now | Target |
|---|---|---|---|---|---|
| KI-001 | **S4** (Low) | `pnpm install` / ESLint peer dependency | `apps/web` depends on `eslint-config-next@16.5.1`, which declares peer `eslint@^2 \|\| ^3 \|\| ^4 \|\| ^5 \|\| ^6 \|\| ^7 \|\| ^8 \|\| ^9`, while the root workspace installs `eslint@10.16.0` (causing an unmet peer-dependency warning during `pnpm install`). | Root `eslint.config.mjs` uses ESLint 10 flat config with `@eslint/js@10.0.1` and `typescript-eslint@8.75.0` directly rather than loading `eslint-config-next`. `pnpm lint` passes across all workspaces with exit code `0` and zero lint errors or warnings. Revisit if `eslint-config-next` adds `eslint@^10` support or Next-specific lint rules are imported later. | Track post-M0 |

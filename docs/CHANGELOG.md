# CHANGELOG.md

## 1.4 (11 December 2026) — Milestone M2 Closed (`SIGNOFF-M2` Approved at `6469eee` — 23.0% MVP)
- Closed Milestone **M2 (`Institution Structure, Delegates, Status Versioning & Normalized Student Transfers`)** upon owner Gate `SIGNOFF-M2` approval at commit `6469eee` on local branch `m2-structure`, preserving M0 and M1 (`0` changes to M1 migrations, `Role` enum, `PERMISSION_MATRIX`, grants, or RLS policies).
- Accepted signoff qualifications: remote GitHub Actions CI remains unverified until push is separately authorized; `6` acceptance-test IDs (`AT-M2-06`, `09`, `D04`, `H02`, `S03`, `U03`) retain documented partial sub-scenario coverage (`41` full/substantial + `6` partial = `47`, `0` untested); original ZIP comparison remains pending; all `OPEN`, `DEFAULT`, and `PROPOSED` decisions remain unconfirmed; `docs/company.pdf` remains untouched/untracked; and `apps/web/next-env.d.ts` (`next typegen` regenerated) is not to be recreated or modified without instruction.
- Reconciled coarse M1 delegate permission wording (`4` permissions: `ORG_TERM_WRITE`, `ORG_SECTION_WRITE`, `ROLE_ASSIGNMENT_WRITE`, `ORG_DEPARTMENT_READ`), closed missing/partial M2 integration test gaps across `04-m2-structure-delegates.int.spec.ts` & `05-m2-students-transfers-rls.int.spec.ts`, and aligned MVP progress arithmetic (`23.0%` closed / `77.0%` remaining).
- Added pure `@attendpro/domain` structure modules (`identifiers.ts`, `statuses.ts`, `delegates.ts`, `subgroups.ts`) and strict `@attendpro/shared` Zod DTOs rejecting deferred `logoStorageKey`, `timezone`, and immutable `admissionNo` fields.
- Added Prisma schema models and SQL migration `20261211000000_m2_structure_transfers_rls` (`btree_gist` v1.7 isolated in dedicated `"extensions"` schema, `18` M2 tables -> `30` application tables / `31` physical tables incl. `_prisma_migrations`, `5` GiST exclusion constraints, minimal `attendpro_rls_definer` SQL grants, `26` M2 `SECURITY DEFINER` routines `#16`–`#41`, `ENABLE` + `FORCE ROW LEVEL SECURITY` on all `18` tables, `EXAM_CELL` `0`-row denial everywhere, and `0` `DELETE`/`TRUNCATE` grants for `attendpro_app`).
- Added shared DB hardening module (`scripts/lib/apply-db-hardening.mjs`) and `pnpm institution:init` (`scripts/institution-init.mjs`).
- Added NestJS `structure/` modules (`Institution`, `Departments`, `Academics`, `Students`, `DelegateAccessService`), `@AllowDelegateCapability` guard support, `501 LOGO_UPLOAD_DEFERRED_Q15`, independent committed `tx_expiry` audit (`#26`), atomic onboarding (`#28`), confidential parent-contact isolation, sensitive student read auditing, and idempotent rollback-safe section transfers.
- Added Next.js M2 UI (`InstitutionStructurePanel`) inside `/admin`, `/hod`, and `/incharge`, verified with Playwright + `@axe-core/playwright` (`wcag22aa` `0` violations).

## 1.3 (10 December 2026) — Milestone M1 Closed (`SIGNOFF-M1` Approved — 15% MVP)
- Closed Milestone **M1 (`Accounts, Unified Login Portal, Roles, Security, Forced RLS & Append-Only Audit`)** upon owner Gate `SIGNOFF-M1` approval; PR [#1](https://github.com/Deekshitkumar24/College-Attendance-App-VJIT/pull/1) (`4541a0e`) merged into `main` at commit `4b2021a`. All unconfirmed institutional/architectural defaults (`D-14`, rate limits, `attendpro_rls_definer`/bootstrap design, `G-01`–`G-04`, `G-06`–`G-10`, `ADR-002`, `ADR-004`) remain unconfirmed.
- Added `docs/M1_SCHEMA_DESIGN.md` (`PART K` design notes + 15 `SECURITY DEFINER` function inventory), Prisma schema models, and SQL migration `20261210000000_m1_identity_rbac_audit` implementing 11 M1 tables, `ENABLE`/`FORCE ROW LEVEL SECURITY`, non-rolling-back `auth_create_initial_main_admin`, append-only `audit_events` trigger, `AT-27` guardian consent RLS isolation (`guardian_student_links` & `guardian_consents`), and `attendpro_rls_definer` (`NOLOGIN BYPASSRLS`) isolation.
- Enforced PostgreSQL session `TimeZone=UTC` (`options: '-c timezone=UTC'`) in `@attendpro/db` `createDbClient()` so Windows local timezone (`IST +05:30`) never shifts `TIMESTAMPTZ` session expiries.
- Added CLI commands: `npm run admin:bootstrap:prepare`, `npm run admin:bootstrap` (hidden TTY secret prompts + `--token-stdin`, rejecting CLI secret flags), and `npm run mfa:rotate-keys`.
- Reconciled all `15` `SECURITY DEFINER` function entries (`1`–`15`) across `packages/db/prisma/migrations/20261210000000_m1_identity_rbac_audit/migration.sql` and `docs/M1_SCHEMA_DESIGN.md`.
- Implemented `@attendpro/shared` auth schemas & PII masking utilities, `@attendpro/domain` central SRS §5.5 permission matrix & auth policies, and `apps/api` Auth/MFA/OTP/RateLimit/CSRF/Users/Audit endpoints.
- Implemented `apps/web` unified `/login`, `/activate/[token]`, `/forgot-password`, `/reset-password/[token]`, `/account/security`, `/admin`, `/hod`, `/audit`, and authenticated role placeholder routes (`/principal`, `/incharge`, `/faculty`, `/student`, `/exam`), verified with Playwright + `@axe-core/playwright` (`wcag22aa` `0` violations).

## 1.2 (9 December 2026) — ADDENDUM_02 & M0 Closure (`G0` Approved)
- Closed Milestone **M0 (Bootstrap)** at 5% total MVP progress upon owner Gate `G0` approval (`ADR-001` and `ADR-003` confirmed; all other defaults `D-01`–`D-31` except `D-07`, `G-01`–`G-10`, `ADR-002`, `ADR-004`, `ADR-005` remain `DEFAULT, not yet confirmed`).
- Added `docs/ADDENDUM_02.md` capturing all Master Build Prompt v2 additions: single login portal & role redirects (`PART G`), invitation resend & import recovery (`ADDITIONS TO v2`), dashboard action lists, absentee/transition ratios (`J.5`, `D-29`), neutral label rule (`D-30`), auto-assignment (`D-31`), common report mailbox (`D-28`), `PART K` pre-migration design notes, and `PART H.11` exclusions (`OUT`).
- Added `docs/MVP_FEATURE_CHART.md` (sections `3.1`–`3.16`, individual rows + `14` `OUT` rows) and `docs/OPEN_QUESTIONS.md` (`Q-01`–`Q-10`).
- Moved legacy `C:` npm/pnpm/Playwright caches to `E:\collegeattendance\` and reinstalled Playwright Chromium to `E:\collegeattendance\.playwright`.

## 1.1.1 (9 December 2026) — M0 Bootstrap
- Initialized pnpm + Turborepo monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/db`, `packages/domain`, `packages/shared`, `infra/seed`, `scripts/`).
- Configured native Windows local services (`pnpm services:check`, no Docker), Prisma 7.10.1 with non-owner role `attendpro_app`, `GET /api/v1/health`, GUARD-01/GUARD-02/GUARD-03, GitHub Actions CI, unit/integration/Playwright smoke tests, and `docs/DECISIONS.md`.

## 1.1 (9 December 2026)
- Added ADDENDUM_01: absentee emails to the Principal and HOD after every submission, with saved and confirmed recipients; Excel and CSV exports; the full list of attendance views; charts from real data only; CI guard against mock data; AT-31 to AT-41.
- Superseded D-07 with D-22.

## 1.0 (9 December 2026)
- Project initialised from AGENTS.md and BUILD_PLAN.md.

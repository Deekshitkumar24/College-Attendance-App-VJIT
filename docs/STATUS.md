# STATUS.md

Milestone: **M3 SIGNED OFF (`SIGNOFF-M3` Approved at `0ba4bd3` — 35.0% MVP [`5.0%` M0 + `10.0%` M1 + `8.0%` M2 + `12.0%` M3])** · **Closed: M0 (`G0`), M1 (`SIGNOFF-M1`), M2 (`SIGNOFF-M2`) & M3 (`SIGNOFF-M3`)** · Local branch: `m3-import` (from `m2-structure` at `34bfb27`)
Last updated: 2026-12-11

## Done (M3 Signed Off at commit `0ba4bd3`; Push/PR, Merge & M4 Pending Separate Authorization)
- **M3 Pure Domain & Shared (`packages/shared/`, `packages/domain/`):**
  - Added strict `.strict()` import schemas & limits in `packages/shared/src/schemas/imports.ts` (`IMPORT_LIMITS`: 10 MB / 20k rows / 40 sheets / 100:1 compression ratio / `250` default batch size, 15-state `ImportJobStatusSchema`, `ImportScanStatusSchema`, deferred columns `parent_email`, `admission_year`, `subgroup_code` excluded per `M3-DEC-03`).
  - Added zero-I/O modules `packages/domain/src/imports/{formula,csv,normalize,mapping,validate,index}.ts` and `imports.test.ts` (`6` tests in `domain`'s `28/28` unit tests): RFC-4180 CSV parser with UTF-8/CP-1252 fallback, 30-row header scanner, Appendix C alias matcher with ambiguous `Roll No`/`Admission No` prompt guard, E.164 `+91`, Unicode spacing, leading-zero & case-preserving `admission_no`/`roll_no`, `DD/MM` vs `MM/DD` date prompt, `=|+|-|@` formula neutralization (`'`), missing formula-cache warning flag, and `CREATE`/`UPDATE`/`NOOP`/`REJECTED` planning.
- **M3 Schema, Migration & RLS Hardening (`packages/db/`, `scripts/`):**
  - Added `4` M3 models (`ImportMapping`, `ImportJob`, `ImportRow`, `ImportCommitKeyHistory`) and additive SQL migration `20261211010000_m3_import_centre_rls` (`34` app tables / `35` physical tables incl. `_prisma_migrations`, `ENABLE` + `FORCE ROW LEVEL SECURITY` on all 4 M3 tables, `uq_import_jobs_active_upload_fp` & `uq_import_jobs_active_commit_key`, `chk_import_jobs_*` lifetime scan & immutable `commit_recovery_started_at` clock constraints, and `10` `SECURITY DEFINER` routines `#42`–`#51` owned by `attendpro_rls_definer` with `(303) ≺ (301)` ordering, ascending-UUID `FOREACH` lock loops, `M3-DEC-10` strict `students.user_id IS NOT NULL` rollback protection, and `NULLIF(..., '00000000-...')` worker audit support).
  - Updated `scripts/lib/apply-db-hardening.mjs` cleanly; preserved zero modifications to M0/M1/M2 SQL migrations.
- **M3 Storage, Scanner, LibreOffice Converter, API & Worker (`apps/api/`, `apps/worker/`):**
  - Extended `StoragePort` & `LocalStorageAdapter` (`putObject`, `getObject`, idempotent `deleteObject` returning `'ABSENT_ALREADY'` on `ENOENT`, `statObject`) strictly for private import/error artifacts (keeping Q-15 logo uploads `501`).
  - Added fail-closed `MalwareScannerPort` (`FailClosedUnconfiguredScannerAdapter` & native `WindowsDefenderScannerAdapter` for `MpCmdRun.exe`; Q-07 production choice stays `OPEN`), `LibreOfficeXlsConverterAdapter` (`501 XLS_CONVERTER_UNAVAILABLE` when `XLS_CONVERTER_PATH` absent; zero JS `.xls` fallback), and `workbook.security.ts` (central-dir zip bomb check, OLE2 encryption/vbaProject macro/externalLink/XXE rejection, SHA-256 tamper detection, `buildErrorWorkbookBuffer`).
  - Built `ImportsController`/`ImportsService`/`ImportsProcessorService`/`ImportsQueueService` (`apps/api/src/imports/`) and BullMQ worker + hourly janitor (`apps/worker/src/imports/m3-worker.ts`): upload dedup, `/rescan` strictly gated to `SCAN_RETRY_EXHAUSTED` + max 2 manual rescans (`MAIN_ADMIN`/`HOD` only), `(303)->(301)` commit key reservation + replay window (`200` replay `<7d`, `202` queued commit), `250`-row batch commits, `MAIN_ADMIN`-only opt-in student activation invites (`tx_invite` `#49`), `TX-A`/`TX-B` `(305)` deduped rollback conflict audit, `runJanitorSweep` clocks (`SCAN_RETRY_EXHAUSTED 24h`, `VALIDATED/recovery 7d`, `PARTIAL_FINALIZED` `EXPIRED_UNCOMMITTED`, `90d` purge), and `extractPgCode` Prisma 7 error mapping.
- **M3 Frontend & E2E (`apps/web/`):**
  - Added `ImportCentrePanel` (`apps/web/src/components/import-centre-panel.tsx`) integrated into `/admin`, `/hod`, and `/incharge` with progressive workflow steps, role-gated `MAIN_ADMIN`-only invite panel, formula/error workbook downloads, and Playwright + axe WCAG 2.2 AA verification (`m3-import.spec.ts`).
- **Pre-M3 Lock-Order Audit Completed:** Inspected `DepartmentsService`, `AcademicsService`, `StudentsService` (incl. `transferStudent`), and M2 triggers alongside M3 `#42`–`#51` + executed concurrent PG16 barrier tests (`AT-M3-18` + `transferStudent` vs M3 commit): confirmed acyclic lock graph (`(303) ≺ (301)` -> `students -> enrolments -> parent_contacts` sorted UUIDs -> `sections FOR SHARE`; keyspace `203` disjoint).

## Verification Results on `m3-import` (11 December 2026)
- `pnpm services:check` (native PostgreSQL 16 `:5432`, Memurai `:6379`, Mailpit `:1025`, `.local-storage/`): exit `0` (**PASSED**).
- `pnpm guard:mock` & `pnpm guard:mock:test`: exit `0` (**PASSED**, 0 GUARD-01/GUARD-02 violations).
- `pnpm lint`: exit `0` (**PASSED**, 0 errors, 0 warnings).
- `pnpm typecheck` (`tsc7`): **10/10** tasks exit `0` (**PASSED**).
- `pnpm build`: **6/6** tasks exit `0` (**PASSED**).
- `pnpm test`: exit `0` (**PASSED** — `domain` `28/28`, `shared` `7/7`, `db` `1/1`, `api` unit `8/8`, `worker` `3/3`, `web` unit `2/2`, `bootstrap-input.test.mjs` `8/8`, plus mock-guard checks).
- `pnpm test:int` (disposable `attendpro_test` DB, all 4 migrations + hardening applied & dropped cleanly): exit `0` (**PASSED** — `8/8` suites, `25/25` tests covering M1 `01`–`02`, `health`, M2 `03`–`05`, and M3 `06`–`07` exercising `AT-M3-01`–`AT-M3-21` incl. injected `ControllableTestXlsConverter` & `ControllableTestScanner`, live `MpCmdRun.exe` Windows Defender CSV probe when binary present, PG16 two-connection `Order A`/`Order B` row-lock barriers `LNK01`–`LNK04`, janitor `RET01`, and `S8` cross-job/M2-transfer deadlock barriers).
- `pnpm e2e` (`PLAYWRIGHT_BROWSERS_PATH=E:\collegeattendance\.playwright`, all 4 migrations applied to dev DB): exit `0` (**PASSED** — `8/8` Chromium + `@axe-core/playwright` `wcag22aa` tests with 0 violations: `m1-auth-rbac` 3/3, `m2-structure` 2/2, `m3-import` 2/2, `smoke` 1/1).
- **`SIGNOFF-M3`:** **SIGNED OFF** (`11 December 2026`) at verified M3 commit `0ba4bd3` on local branch `m3-import`, with the following explicitly documented owner qualifications:
  1. `Q-07` remains `OPEN`; no production malware-scanning engine has been selected (unconfigured runtimes fail closed).
  2. Real host-based LibreOffice `.xls` conversion and performance verification remain pending installation of LibreOffice (`XLS_CONVERTER_PATH` absent -> `501 XLS_CONVERTER_UNAVAILABLE`).
  3. Remote GitHub Actions CI remains unverified because `m3-import` has not been pushed.
  4. Original ZIP comparison remains pending (`0` `.zip` files in `E:\collegeattendance\`).
  5. All `OPEN`, `DEFAULT`, and `PROPOSED` decisions (`Q-01`–`Q-17`, `D-01`–`D-31` except `D-07`, `G-01`–`G-10`, `ADR-002`/`004`/`005`, M1 rate limits/`attendpro_rls_definer`, `M2-DEC-01`–`09`, `M3-DEC-01`–`11`) retain their existing unconfirmed statuses.
- **Not Authorized Yet:** Git push, PR creation, merge to `main`/`m2-structure`, and M4–M9 (`65.0%` remaining) planning or implementation await separate explicit owner authorization.
- **Deferred / Host Conditions (Inherited):** Optional columns `parent_email`, `admission_year`, `subgroup_code`, faculty/subject imports (`M3-DEC-03`), and institution logo uploads (`Q-15` -> `501`) remain deferred; `apps/web/next-env.d.ts` clean (`0` working-tree delta); `docs/company.pdf` untouched & untracked; `m2-structure` untouched at `34bfb27`.

---

## Previously Done (M2 Signed Off at `6469eee`; M1 PR #1 Merged at `4b2021a`; M0 `G0` Approved)
- **M2 Domain & Shared (`packages/domain/`, `packages/shared/`):**
  - Added pure zero-I/O modules `structure/identifiers.ts` (`normalizeIdentifierPreserveLeadingZeros`), `structure/statuses.ts` (`resolveStatusDefinitionForDate`, `validateStatusDefinitionInput`, `ATTENDED`-only `0.00..1.00` weights, `NOT_RECORDED` locked `BLOCKING`), `structure/delegates.ts` (closed 9-capability allowlist -> 4 coarse M1 permissions with dual ceiling on `manage_section_incharges`, inclusive `[validFrom, validTo]` <= `180` inclusive calendar days `validTo <= validFrom + 179`), and `structure/subgroups.ts` (`ROLL_RANGE` / `IMPORT_COLUMN` preserving leading zeros).
  - Added strict `.strict()` DTOs in `packages/shared/src/schemas/structure.ts` rejecting deferred `logoStorageKey` (`Q-15`), `timezone` (`Q-09`), and immutable `admissionNo` updates.
- **M2 Schema, Migration & Privilege Hardening (`packages/db/`, `scripts/`):**
  - Added `18` M2 Prisma models and migration `20261211000000_m2_structure_transfers_rls` (`btree_gist` in `"extensions"` schema; `30` app tables / `31` physical tables incl. `_prisma_migrations`; `5` GiST exclusion constraints; `13` callable + `13` trigger-only `SECURITY DEFINER` routines `#16`–`#41` owned by `attendpro_rls_definer`; `ENABLE` + `FORCE ROW LEVEL SECURITY` on all `18` tables; zero `DELETE`/`TRUNCATE`/`TRIGGER`/`REFERENCES` for `attendpro_app`; column-exact grants on `attendance_status_definitions`, `department_delegates`, `students`, and write-only `student_parent_contacts` `INSERT` for `#28`).
  - Zero modifications to M0 (`init_m0`) or M1 (`m1_identity_rbac_audit`, `Role` enum, `PERMISSION_MATRIX`, M1 grants/policies, `AuthGuard`).
  - Added `scripts/lib/apply-db-hardening.mjs` (shared across `db:migrate` & `test:int`) and `scripts/institution-init.mjs` (`pnpm institution:init`).
- **M2 API Modules (`apps/api/src/structure/`, `apps/api/src/auth/`):**
  - Added `InstitutionController/Service` (`POST /institution/init`, `GET/PATCH /institution`, `POST /institution/logo` -> `501 LOGO_UPLOAD_DEFERRED_Q15`, contiguous status version replacement using `pg_advisory_xact_lock` + tail `FOR UPDATE` + deferred `#36`).
  - Added `DepartmentsController/Service` (department CRUD, concurrent `FOR UPDATE` HOD appointment/replace/revoke & `#27` stale pointer reconciliation, `DELEGATE_CAPABILITY` + `tx_expiry` pre-read committed audit `#26` & `pg_advisory_xact_lock_shared`/`pg_advisory_xact_lock` serialization).
  - Added `AcademicsController/Service` (programmes, years, semesters `#37`, sections `#32` two-layer in-charge binding, subgroups, subjects/offerings/allocations `#38`–`#40`, holidays) and `StudentsController/Service` (atomic onboarding `#28`, confidential `student_parent_contacts` isolation, sensitive single-record `student.profile_viewed`/`student.history_viewed` audits, atomic idempotent transfers, cross-dept `MAIN_ADMIN` enforcement).
- **M2 Frontend & E2E (`apps/web/`):**
  - Added `InstitutionStructurePanel` integrated into `/admin`, `/hod`, and `/incharge` with `WCAG 2.2 AA` contrast and keyboard-accessible tabs.
  - Note on `apps/web/next-env.d.ts`: Never staged or committed; running `next typegen` (`pnpm --filter @attendpro/web typecheck`) regenerated it back to `import "./.next/types/routes.d.ts";` and cleared its pre-existing uncommitted `.next/dev/types/routes.d.ts` working-tree delta.

## Not done
- M3–M9 milestones and Launch Readiness (`77.0%` remaining; awaiting separate authorization for push/PR of `m2-structure` and `PLAN-M3`).
- Deferred / Out of Scope in M2: institution logo upload (`Q-15` / `501 LOGO_UPLOAD_DEFERRED_Q15`, `StoragePort` unchanged), timezone selection UI (`Q-09` provisional UTC), student self-service roster page UI polish / portal expansions beyond M2 scope, guardian portal (`OUT`), year-end promotion (`Q-08` / M9).

## Final verification results (branch `m2-structure`, 11 December 2026 — Post-Remediation)
- `pnpm services:check` (native PostgreSQL 16 `:5432`, Memurai `:6379`, Mailpit `E:\collegeattendance\tools\mailpit\mailpit.exe` `:1025`, `.local-storage/`): exit `0` (**PASSED**; temporary Mailpit process stopped cleanly after verification).
- `pnpm guard:mock` & `pnpm guard:mock:test`: exit `0` (**PASSED**, zero GUARD-01 / GUARD-02 violations).
- `pnpm lint`: exit `0` (**PASSED**, zero errors/warnings).
- `pnpm typecheck` / `tsc7` (`domain`, `shared`, `db`, `api`, `worker`, `web`, `seed` — 10/10 tasks) + `pnpm build` (6/6 tasks): exit `0` (**PASSED**).
- `pnpm test` (`domain` 22/22, `shared` 7/7, `db` 1/1, `api` 4/4, `worker` 3/3, `web` 2/2, `bootstrap-input.test.mjs` 8/8): exit `0` (**PASSED**).
- `pnpm test:int` (disposable `attendpro_test`, all 3 migrations applied & dropped): exit `0` (**PASSED**, `6/6` suites, `16/16` tests covering M1 `01`–`02`, `health`, and M2 `03`–`05` across all `47` canonical `AT-M2-*` scenarios: `41` full/substantial direct automated assertions + `6` partial automated assertions (`AT-M2-06`, `09`, `D04`, `H02`, `S03`, `U03`) whose remaining secondary edge permutations rely on PostgreSQL DDL constraints/triggers or API guards; `0` completely untested IDs).
- `pnpm e2e` (`PLAYWRIGHT_BROWSERS_PATH=E:\collegeattendance\.playwright` with per-run `RATE_LIMIT_PREFIX` against disposable `attendpro_e2e` DB, then dropped): exit `0` (**PASSED**, `6/6` Playwright + `@axe-core/playwright` `wcag22aa` tests with zero violations: `m1-auth-rbac` 3/3, `m2-structure` 2/2, `smoke` 1/1).
- Remote CI (`GitHub Actions`): **NOT VERIFIED** — branch `m2-structure` remains local only pending explicit owner authorization to push.
- Security hygiene: `git ls-files .env` empty; `git diff -- apps/web/next-env.d.ts` empty (pre-existing delta cleared by `next typegen`); M1 `01`/`02` suites pass unmodified.

## Known issues (S1 to S4)
- **KI-001 (S4 Low):** `eslint-config-next@16.5.1` peer warning (`eslint@^9` vs `eslint@10.16.0`); safe under root flat config.

## Pending approvals & open questions (`docs/DECISIONS.md`, `docs/OPEN_QUESTIONS.md`)
- **`SIGNOFF-M2`:** **SIGNED OFF** (`11 December 2026`) at verified remediation commit `6469eee` on local branch `m2-structure`, with the following explicitly accepted qualifications: (1) Remote GitHub Actions CI remains unverified until push is separately authorized; (2) `6` acceptance-test IDs (`AT-M2-06`, `09`, `D04`, `H02`, `S03`, `U03`) retain documented partial sub-scenario coverage; (3) original ZIP comparison remains pending; (4) all `OPEN`, `DEFAULT`, and `PROPOSED` decisions remain unconfirmed; (5) `docs/company.pdf` remains untouched and untracked; and (6) `apps/web/next-env.d.ts` is not to be recreated or modified without instruction. Awaiting separate authorization for push/PR, merge, and `PLAN-M3`.
- **Unconfirmed Decisions:** `Q-01`–`Q-17` (`OPEN`), `D-01`–`D-31` except `D-07` (`DEFAULT, not yet confirmed`), `G-01`–`G-10` (`DEFAULT, not yet confirmed`), `M2-DEC-01`–`M2-DEC-09` (`PROPOSED, NOT YET CONFIRMED`), `ADR-002`, `ADR-004`, `ADR-005` (`DEFAULT, not yet confirmed`), rate limits & `attendpro_rls_definer` (`PROPOSED, NOT YET CONFIRMED`).
- **Original ZIP comparison:** Pending — zero `.zip` files present in `E:\collegeattendance\`.
- **SMS / WhatsApp / Production Email:** Untested in development (`G-06` uses Mailpit/email only); real provider integrations await `Q-10` credentials.


---

## PLAN-M3 Planning Closure (`PLAN-M3 APPROVED` — 11 December 2026)
- **Planning Approval:** Owner explicitly approved the reconciled `PLAN-M3` specification (`docs/M3_PLAN.md`, `docs/M3_SCHEMA_DESIGN.md`) for planning and documentation closure only.
- **Implementation Boundary Preserved:** Branch `m3-import` has **not** been created, zero M3 code/migrations/tests/scripts/configs exist, M0/M1/M2 code and migrations are untouched, local branch `m2-structure` remains at `34bfb27`, and `M3-DEC-01`–`M3-DEC-11`, `Q-07`, `Q-15`, `D-15`, and all existing `OPEN`/`DEFAULT`/`PROPOSED` items remain unconfirmed.
- **Remaining Technical Verification Obligations Before `SIGNOFF-M3`:**
  1. Complete M2/M3 cross-milestone lock-order audit (inspect M2 triggers `#28`–`#41`, `StudentsService` lines `1–249`, `DepartmentsService`, and `AcademicsService` + execute concurrent PG16 M2/M3 integration tests).
  2. Resolve `Q-07` production malware scanner selection (fail-closed production enforcement stays mandatory).
  3. Execute full Vitest, Supertest PG16 (`AT-M3-01`–`AT-M3-21`), LibreOffice 20,000-row `.xls` performance benchmarks, Playwright + axe WCAG 2.2 AA, `GUARD-01`–`03`, lint, typecheck, and build only after separate explicit authorization to create `m3-import` and begin M3 implementation.

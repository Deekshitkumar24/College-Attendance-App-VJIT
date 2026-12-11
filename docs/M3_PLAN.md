# `PLAN-M3`: Excel & CSV Student Roster Import Centre (`M3` Approved Planning Specification)

> **Status:** **`PLAN-M3 APPROVED`** (Owner planning & documentation closure recorded on **11 December 2026**).  
> **Implementation Boundary:** **Planning approval only.** Branch `m3-import`, M3 migrations, source code, tests, scripts, and configs have **not** been created and remain **unstarted** pending separate explicit implementation authorization.  
> **Unconfirmed Decisions Preserved:** `M3-DEC-01`–`M3-DEC-11` (`PROPOSED, NOT YET CONFIRMED`), `Q-01`–`Q-17` (`OPEN` — specifically `Q-07` production malware scanner engine unselected & `Q-15` institution logo upload deferred), `D-01`–`D-31` except `D-07` (`DEFAULT, not yet confirmed` — specifically `D-15`), `G-01`–`G-10` (`DEFAULT, not yet confirmed`), `ADR-002`/`004`/`005` (`DEFAULT, not yet confirmed`), `M2-DEC-01`–`M2-DEC-09` (`PROPOSED, NOT YET CONFIRMED`), and M1 proposed rate limits / `attendpro_rls_definer` remain **unconfirmed**.  
> **Authoritative Schema & Lock Companion:** [M3_SCHEMA_DESIGN.md](file:///e:/collegeattendance/antigravity-attendance/docs/M3_SCHEMA_DESIGN.md)

---

## 1. M3 Scope & Weight (`m3-import`, 12% MVP Contribution)

* **Included (`F-M3-01`–`F-M3-15` UI/API/Worker subset for Student Roster Imports):**
  * Student roster imports only (`CSV` UTF-8 / Windows-1252 fallback, `XLSX`, headless LibreOffice `.xls` conversion with strict hash & OOXML security re-validation).
  * Import-only `StoragePort` extension (`putObject`, `getObject`, `deleteObject`) and `LocalStorageAdapter` scoped solely to private uploaded source workbooks, temporary converted `.xlsx` artifacts, and generated error/reconciliation workbooks (`.local-storage/` locally; zero MinIO/Docker/containers).
  * Saved mapping templates (`import_mappings`), header-row detection (`<= 30` rows), Appendix C alias matching, explicit disambiguation (never silent `Roll No` vs `Admission No`), E.164 `+91` phone normalization, Unicode name normalization, cached formula-cell reading, and formula-injection escaping (`'=` / `'+` / `'-` / `'@`) on import/export.
  * Hardened pre-parse & post-conversion limits (`10 MB`, `20,000` rows, `40` sheets, password/macro/`vbaProject.bin`/XEE/external-link/archive-bomb rejection).
  * Fail-closed `MalwareScannerPort` (`Q-07` `OPEN`: production refuses parsing, `.xls` conversion, and commit whenever configured scanner is missing, unavailable, or unsuccessful).
  * `250`-row configurable commit batching, `MAIN_ADMIN`-only opt-in student activation invitations reusing M1 `UsersService` & `AuthService.activateAccount` inside atomic `tx_invite` pre-email dispatch, 24-hour whole-job rollback (`TX-A` + `TX-B`), bounded retry deadlines, and hourly BullMQ retention janitor.
* **Excluded / Untouched:**
  * Institution logo uploads (`Q-15` `OPEN`, stays blocked/deferred), optional `parent_email`, `admission_year`, `subgroup_code`, faculty/subject imports (`IMPORT_FACULTY_SUBJECTS` stays deferred from M3), legacy `.xls` JS fallback parsers, silent non-admin account creation (`HOD`/`INCHARGE` denied), Docker/containers/Testcontainers, and **zero modifications to M0/M1/M2 code, migrations, grants, triggers, or policies**.

---

## 2. User-Facing Endpoints & Role Authorization Matrix

*(Aligned with M1 `PERMISSION_MATRIX`. Note: `PARTIAL_FINALIZED` is an internal janitor-only state transition — there is **no** `/finalize-partial` user-facing HTTP endpoint.)*

| Endpoint | `MAIN_ADMIN` | `HOD` / Active `manage_student_profile` Delegate | `INCHARGE` | `FACULTY` / `STUDENT` / `EXAM_CELL` / `AUDITOR` |
|---|---|---|---|---|
| `POST /api/v1/imports/upload` | Full scope | Own department | Own section | `403` |
| `GET/POST/PATCH /api/v1/imports/mappings` & `.../archive` | Full scope | Own department templates | Read dept shared + write own section | `403` |
| `GET /api/v1/imports/:jobId` & `.../error-workbook` | Full scope | Own department | Own section | `403` *(RLS `0` rows)* |
| `POST /api/v1/imports/:jobId/commit` | Full scope | Own department | Own section *(via `#48` routine)* | `403` |
| `POST /api/v1/imports/:jobId/retry-commit` | Full scope | Own department | Own section | `403` |
| `POST /api/v1/imports/:jobId/rescan` | Full scope *(`SCAN_RETRY_EXHAUSTED` only)* | Own dept *(`HOD` only; delegates `403`; `SCAN_RETRY_EXHAUSTED` only)* | `403` | `403` |
| `POST /api/v1/imports/:jobId/rollback` | Full scope (`< 24h`) | Own department (`< 24h`) | Own section & own import (`< 24h`) | `403` |
| `POST /api/v1/imports/:jobId/trigger-invites` & `/retry-invites` | Allowed (`USER_ACCOUNT_WRITE: FULL`) | `403` | `403` | `403` |

---

## 3. Proposed M3 Architecture & Policy Decisions (`M3-DEC-01`–`M3-DEC-11`, `PROPOSED, NOT YET CONFIRMED`)

| ID | Topic | Proposed Decision | Status |
|---|---|---|---|
| **M3-DEC-01** | Import-only `StoragePort` extension | Extend `StoragePort` (`putObject`/`getObject`/`deleteObject`) and `LocalStorageAdapter` strictly for private import uploads, temp converted `.xlsx`, and error workbooks; logo uploads stay deferred (`Q-15`). | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-02** | Fail-closed `MalwareScannerPort` (`Q-07`) | Require configured, healthy `MalwareScannerPort` in production before parsing, LibreOffice conversion, or commit; fail closed otherwise; production scanner engine remains unselected (`Q-07`). | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-03** | Student-roster-only scope | Limit M3 to student roster imports; defer optional columns and faculty/subject imports. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-04** | Preserved M2 identifiers (`Q-12`) | Preserve trimmed, case-preserving identifiers with leading zeros and existing M2 case-insensitive uniqueness; zero M2 DB modifications. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-05** | `MAIN_ADMIN`-only opt-in invitations | Commit students independently of `users`; invitations require explicit `MAIN_ADMIN` opt-in via M1 `UsersService` + `#49` inside `tx_invite` before email dispatch. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-06** | Headless LibreOffice `.xls` conversion & re-validation | Convert `.xls` strictly via configured headless LibreOffice binary after raw scan; verify `converted_xlsx_sha256` + full OOXML security gates before parsing; zero fallback parsers. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-07** | Whole-job rollback & `TX-A`/`TX-B` conflict durability | Roll back atomically in `TX-A` (`#50`); abort zero-write via `RollbackConflictAbortSentinel` on conflict and persist deduplicated `import.rollback_conflict` in `TX-B` (`409`). | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-08** | Operational TTLs, lifetime scan caps & internal `PARTIAL_FINALIZED` | Preserve `D-15` (`DEFAULT`: 90-day import files, 7-year audit logs); apply `24h` rollback window, `24h` `SCAN_RETRY_EXHAUSTED` window (`<=5` lifetime auto, `<=2` lifetime manual from `SCAN_RETRY_EXHAUSTED` only), `7d` uncommitted `staging_expires_at` (`validated_at + 7d` on `VALIDATED`), and immutable `7d` `commit_recovery_started_at + 7d` ceiling finalizing `PARTIAL_FAILED -> PARTIAL_FINALIZED` internally. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-09** | `250`-row configurable commit batching | Commit staging rows in `250`-row configurable batches as initial benchmarkable baseline. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-10** | Strict linked-account rollback protection | Apply Policy Choice 1 uniformly to `APPLIED_CREATE` and `APPLIED_UPDATE`: rereading `students.user_id IS NOT NULL` under `FOR UPDATE` (or any `invited_user_id IS NOT NULL`) aborts whole-job rollback `409` + `TX-B` conflict audit with zero academic-column exceptions. | `PROPOSED, NOT YET CONFIRMED` |
| **M3-DEC-11** | Active reservation (`7d`) vs. permanent `import_commit_key_history` | Reserve `commit_key_reserved = true` for `7 days` (`commit_key_expires_at`) on `COMPLETED` for idempotent `200 OK` replays; enforce race-safe global key ownership forever via `import_commit_key_history` `PRIMARY KEY` + `(303)` (`#47`), blocking stale cross-job reuse (`409`). | `PROPOSED, NOT YET CONFIRMED` |

---

## 4. Acceptance-Test Criteria (`AT-M3-01`–`AT-M3-21` — Future Implementation Requirements)

*(All runtime, concurrency, performance, and security behaviors below are `[Proposed design]` / `[Not independently verified]` future verification gates required prior to `SIGNOFF-M3`.)*

| ID | Actor & Scope | Preconditions & Concurrent Operations | Expected Outcome, DB State & Audit |
|---|---|---|---|
| **AT-M3-01** | `HOD` (dept A) + neg `STUDENT`/`HOD` (dept B) | Upload CSV/XLSX, zip bomb, `.xlsm` macro, `=HYPERLINK` (`AT-21`, `AT-22`) & `import_mappings` CRUD | Valid `201`; bomb/macro `422` (`FAILED_PERMANENT`, source purged `0d`, `upload_fp` released); formula escaped (`'=`); unauth `403`. Audits: `import.uploaded`, `import.rejected`, `import.mapping_*`. |
| **AT-M3-02** | `INCHARGE` (own section) | `.xls` via configured LibreOffice vs missing binary | Converts + validates (`VALIDATED`); missing binary fails explicitly (`FAILED_PERMANENT`/`500`), zero legacy fallback; cross-section `403`. Temp `.xlsx` purged cleanly. |
| **AT-M3-03** | `HOD` (dept A) | Leading zeros (`00412`), mixed case (`CsE-09`), CI file duplicate (`AT-02`, `AT-23`) | Flags CI collision in escaped error workbook; valid IDs preserved verbatim (`0` M2 schema edits). |
| **AT-M3-04** | `HOD` (`NODE_ENV=production`) | `Q-07` scanner missing/unavailable in production | Fails closed (`SCAN_UNAVAILABLE_RETRYABLE`); parsing/conversion/commit blocked (`422`/`503`, `0` students). Audit: `import.scan_unavailable`. |
| **AT-M3-05** | Worker + `MAIN_ADMIN`/`HOD` + neg `INCHARGE`/`FACULTY`/delegate | `/rescan` in `SCAN_UNAVAILABLE_RETRYABLE`; 5 auto fails -> `SCAN_RETRY_EXHAUSTED`; concurrent `/rescan` #1, #2 (`<24h`) via `#45`, #2 fails | `SCAN_UNAVAILABLE_RETRYABLE` returns `409 RESCAN_ONLY_ALLOWED_WHEN_EXHAUSTED`; `auto_scan_attempts=5` never reset; `#45` clears deadlines entering `SCANNING`, #2 fail -> `FAILED_PERMANENT` (`deadlines=NULL`, source purged `0d`, `upload_fp` released); unscoped/delegate `403`. Audits: `import.manual_rescan_requested`, `import.scan_permanently_failed`. |
| **AT-M3-06** | Janitor `#51` vs Scan Worker `#44` | Expired `SCAN_RETRY_EXHAUSTED` (`>=24h`) vs active `SCANNING` (`>24h`) | Expired -> `CLEANED_UP` (`deadlines=NULL`, source purged, `upload_fp` released, `import.cleaned_up`); active `SCANNING` skipped under `(301)` & clean scan honored (`VALIDATING` -> `VALIDATED`). |
| **AT-M3-07** | `HOD` (dept A) | Batch 1 fails `FAILED_COMMIT_RETRYABLE` (`commit_recovery_started_at = T0`); retry transitions to `PARTIAL_FAILED` (`T0+2h`); `/retry-commit` completes `<7d` | `commit_recovery_started_at = T0` and `commit_recovery_deadline_at = T0 + 7d` preserved immutable across states/retries; `250`-row batches consistent; `import.manual_commit_retry_requested`. |
| **AT-M3-08** | `MAIN_ADMIN` + neg `HOD`/`INCHARGE` | Explicit opt-in `triggerInvites=true` (`AT-03`) | `HOD`/`INCHARGE` -> `403`; `MAIN_ADMIN` -> `202` pre-email M1 provisioning (`#49`) + Mailpit delivery + `user.invited`. |
| **AT-M3-09** (`INV04`) | `MAIN_ADMIN` invite vs rollback | Concurrent `/trigger-invites` & `/rollback` on `(301)` | Second caller -> `409` (`INVITES_ALREADY_PROVISIONED` or `JOB_ALREADY_ROLLED_BACK`); `0` orphan M1 records; `0` emails if rollback won. |
| **AT-M3-10** (`TXB01`) | `MAIN_ADMIN` rollback (`#50`) | Conflict in `TX-A`; repeat retry & simulated `TX-B` DB failure | Conflict -> `409 ROLLBACK_CONFLICT` (`TX-A` `0` writes); `(305)` deduped `import.rollback_conflict`; `TX-B` error -> `500 ROLLBACK_AUDIT_FAILED`. |
| **AT-M3-11** (`LNK01`) | `MAIN_ADMIN` `linkStudentUser` vs Rollback (`APPLIED_CREATE`) | Order A (`link` commits 1st) & Order B (Rollback locks `students` 1st) | Order A -> `409` + TX-B audit; Order B -> `link` blocks on PG row lock then fails `P2025` after delete (`ROLLED_BACK`, `0` orphan links). |
| **AT-M3-12** (`LNK02`) | `MAIN_ADMIN` rollback (`APPLIED_UPDATE` **pre-existing link**) | Student already had `user_id = U0` pre-import; call `/rollback` | Rereads `U0 IS NOT NULL` under `FOR UPDATE` -> aborts entire job `409` (`M3-DEC-10`, zero academic exception, TX-B `import.rollback_conflict`). |
| **AT-M3-13** (`LNK03`) | `MAIN_ADMIN` `linkStudentUser` vs Rollback (`APPLIED_UPDATE`, **Order A**) | Concurrent `linkStudentUser` commits `NULL -> U` before Rollback locks `students` | Rollback rereads `user_id = U IS NOT NULL` -> `409 ROLLBACK_CONFLICT` (`U` & `after_snapshot` kept, TX-B audit). |
| **AT-M3-14** (`LNK04`) | `MAIN_ADMIN` Rollback (`APPLIED_UPDATE`, **Order B**) vs `linkStudentUser` | Rollback locks `students (user_id IS NULL)` first (even after `link` unlocked `findUnique`), commits restore, `link`'s `UPDATE` wakes | Rollback -> `200 OK`; `linkStudentUser` wakes sequentially & sets `user_id = U` (`200 OK`) on restored row (`import.rolled_back`). |
| **AT-M3-15** (`FP01`) | `HOD` (dept A) | Duplicate upload while active vs re-upload after `COMPLETED`/`PARTIAL_FINALIZED`/`ROLLED_BACK`/`FAILED_PERMANENT`/`CLEANED_UP` | Active returns existing `jobId`; released creates fresh `UPLOADED` (`201`, `import.uploaded`). |
| **AT-M3-16** (`IDEM01`) | `HOD` (dept A) | `Job 1` `COMPLETED` (`upload_fp` released): replay `K1` `<7d`, fresh `Job 2` w/ `K2`, replay `K1` `>7d` on `job1` & `job2` | `<7d` `K1` on `job1` -> `200`; `Job 2` w/ `K2` -> `202`; `>7d` `K1` on `job1` -> `409 COMMIT_REPLAY_WINDOW_EXPIRED`; `K1` on `job2` -> `409 STALE_COMMIT_IDEMPOTENCY_KEY`. |
| **AT-M3-17** (`RET01`) | Janitor `#51` + `StoragePort` | State TTLs (`SCAN_RETRY_EXHAUSTED` `24h`, `VALIDATED` `validated_at+7d`, `FAILED_COMMIT_RETRYABLE` `commit_recovery_started_at+7d`, `PARTIAL_FAILED` `<24h` vs `>=7d`, `FAILED_PERMANENT` `0d`/`90d`, `COMPLETED`/`PARTIAL_FINALIZED`/`ROLLED_BACK` `90d` `D-15`), `ENOENT`, transient I/O error + retry | Pre-commit/retryable -> `CLEANED_UP`; `PARTIAL_FAILED >= 7d` -> terminal `PARTIAL_FINALIZED` (`EXPIRED_UNCOMMITTED`, blocks `/rollback` & `/retry-commit` `409`); `90d` purges blobs keeping terminal DB state; `ENOENT` idempotent; I/O fail retries next run. |
| **AT-M3-18** (`DL01`) | Concurrent API + Worker Pool | **8 deterministic barrier schedules** + stress (**S1**–**S7** same-job/upload + **S8** cross-job `Job A` & `Job B` touching shared `students` `S1, S2` in reversed CSV row order) | Zero PG `40P01` deadlocks across all 8 barriers & stress; `S8` sequential `FOREACH` UUID order (`students` -> `enrolments` -> `parent_contacts`) prevents reverse edges; `(303) ≺ (301)` & `(302)` deterministic. *(M2 transfer lock inspection/test still required before claiming cross-milestone freedom.)* |
| **AT-M3-19** (`XLS01`) | `HOD` + Worker | LibreOffice `.xls -> .xlsx`: valid output hash/OOXML, injected macro/`externalLink`, or tampered `converted_xlsx_sha256` | Valid -> `VALIDATED` (`import.xls_converted`) + temp cleaned; tampered/macro/link -> `422 FAILED_PERMANENT` + immediate purge (`import.converted_artifact_rejected`). |
| **AT-M3-20** (`KEY01`) | Concurrent `HOD` Clients (`PG Barrier`) | **Post-7d concurrency race:** After `Job 1` releases `commit_key_reserved=false`, concurrent `POST /job2/commit` & `POST /job3/commit` submit `K1` or fresh `K_new` | With `K1`: BOTH abort `409 STALE_COMMIT_IDEMPOTENCY_KEY`; with `K_new`: `(303)` + `import_commit_key_history` PK allows strictly 1 winner (`job2`) & rejects `job3` (`409`). |
| **AT-M3-21** (`AUTH01`) | `MAIN_ADMIN`, `HOD`, `INCHARGE`, `FACULTY` | Scoped rollback & `/finalize-partial` absence: `MAIN_ADMIN` any; `HOD` own vs cross-dept; `INCHARGE` own vs cross-section; `FACULTY`; `POST /finalize-partial` | `MAIN_ADMIN` `200`; `HOD` own `200` / cross `403` (RLS `404`); `INCHARGE` own `200` / cross `403`; `FACULTY` `403`; `/finalize-partial` `404 Not Found`. |

---

## 5. Remaining Pre-Signoff Audit & Verification Obligations

1. **M2 Cross-Milestone Lock-Order Inspection & Testing (`[Not independently verified]`):** Before claiming M2/M3 deadlock freedom, inspect M2 trigger bodies (`#28`–`#41` in [migration.sql](file:///e:/collegeattendance/antigravity-attendance/packages/db/prisma/migrations/20261211000000_m2_structure_transfers_rls/migration.sql#L1352-L1496)), `StudentsService` lines `1–249`, `DepartmentsService`, and `AcademicsService` for reverse row lock ordering against M3 `#48`/`#50`, and execute concurrent M2/M3 PostgreSQL 16 integration tests.
2. **Production Malware Scanner Selection (`Q-07` `OPEN`):** No scanner binary/engine is selected or verified; production deployments must remain fail-closed until `Q-07` is resolved.
3. **Full Runtime & Load Execution Post-Approval:** All Vitest unit specs, Supertest PG16 suites (`AT-M3-01`–`AT-M3-21`), LibreOffice 20,000-row `.xls` performance benchmarks, Playwright + axe WCAG 2.2 AA E2E specs, and CI checks (`GUARD-01`–`GUARD-03`, lint, typecheck, build) execute only after explicit authorization to create `m3-import`.

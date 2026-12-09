# ADDENDUM_02.md

**AttendPro Version 1.2 Additions & Clarifications** (effective 9 December 2026)

This addendum records every requirement, policy default, workflow rule, and Scope Exclusion from **AttendPro Master Build Prompt v2** (and its `ADDITIONS TO v2`) that adds to or updates `docs/ADDENDUM_01.md`, `docs/BUILD_PLAN.md`, `docs/MVP_FEATURE_CHART.md`, and `docs/AttendPro_SRS_PRD_v1.0.pdf`.

**Source precedence when documents disagree:**
1. `Master Build Prompt v2` / `docs/ADDENDUM_02.md`
2. `docs/ADDENDUM_01.md`
3. `docs/BUILD_PLAN.md`
4. `docs/MVP_FEATURE_CHART.md`
5. `docs/AttendPro_SRS_PRD_v1.0.pdf`

---

## 1. Platform Delivery, Environment & Gate Model

- **Windows-first tooling & cache paths:** All project scripts execute natively in PowerShell and `cmd` via Node helper scripts (`scripts/*.mjs`); no bash-only syntax in `package.json`, no Docker, no containers, and no MinIO (`ADR-001`). Local pnpm/npm caches and Playwright browsers (`PLAYWRIGHT_BROWSERS_PATH=E:\collegeattendance\.playwright`) reside on `E:\collegeattendance\` to protect `C:` free disk space.
- **Milestone branch & gate workflow:** Each milestone M1–M9 and launch readiness is implemented on its own branch (`m1-accounts`, `m2-structure`, `m3-import`, `m4-timetable`, `m5-marking`, `m6-corrections`, `m7-analytics`, `m8-reports`, `m9-hardening`, `launch-readiness`), opened as a PR into `main`, verified by green GitHub Actions CI, and merged only after explicit owner sign-off (`PLAN-Mn` before build; `SIGNOFF-Mn` before merge/next milestone).
- **Progress weighting:** M0 `5%`, M1 `10%`, M2 `8%`, M3 `12%`, M4 `10%`, M5 `12%`, M6 `8%`, M7 `13%`, M8 `13%`, M9 `6%`, Launch readiness `3%` (`100%` total).
- **Schema design notes (`PART K` addition):** Before creating any new Prisma migration, document the new tables' purpose, fields, primary key, foreign keys, unique constraints, indexes, scope/ownership, RLS rule, audit events written, retention class, and migration/rollback notes.
- **Standardized reporting (`PART O` & `PART P`):** Keep `docs/STATUS.md`, `docs/CHANGELOG.md`, `docs/DECISIONS.md`, `docs/OPEN_QUESTIONS.md`, and `docs/MVP_FEATURE_CHART.md` current at every step, reporting exact feature-row fields, exit codes, quoted outputs, CI run IDs/URLs/SHAs, and blocking questions.

---

## 2. Single Login Portal & Role Redirects (`PART G`, M1)

- **One sign-in page:** Every user signs in exclusively at `/login` (institutional ID or email + password, followed by TOTP MFA where required). Separate per-role login pages are prohibited.
- **Post-login redirects:**
  - Main Admin -> `/admin`
  - Principal -> `/principal`
  - HOD -> `/hod`
  - Faculty In-charge -> `/incharge`
  - Subject Faculty -> `/faculty`
  - Substitute Faculty -> `/faculty` (scoped strictly to the substituted sessions and date range)
  - Student -> `/student`
  - Exam Cell -> `/exam`
  - Auditor -> `/audit`
- **Portal navigation & access rules:**
  - Multi-role users land on the home route of their last-used role and can switch active role via a **header role switcher (`G-04`)**, which rotates session privileges cleanly.
  - Failed sign-ins always display a uniform error message regardless of whether the account exists.
  - Signed-out users opening a protected route authenticate at `/login` and return to that URL only if their role permits it.
  - Signed-in users visiting a forbidden route see `"You do not have access to this page"` with zero leaked data.

---

## 3. Identity, Accounts & Upload Security Additions (`PART H.1`–`H.3`)

- **First Main Admin setup command (`G-02`, M1):** `npm run admin:bootstrap` (backed by a Node script) creates the initial `MAIN_ADMIN` interactively only when zero `MAIN_ADMIN` accounts exist, logs an audit event, and refuses to run again thereafter.
- **Invitation resend (`ADDITIONS TO v2 -> PART H.1`, M1):** An authorised Main Admin or HOD can resend an activation link (72h expiry). Each resend invalidates the previous activation token, and both resends and expiries are recorded in the audit log (`AT-24`).
- **Forgot password flow (`G-01`, M1):** Request form never reveals account existence; generates a single-use reset link valid for 30 minutes and revokes all active user sessions upon password reset.
- **MFA recovery codes (`G-03`, M1):** Ten single-use recovery codes shown once upon TOTP enrolment and stored hashed; regenerating codes requires a valid MFA check.
- **Student one-time code (`G-06`, M1):** Six-digit code valid for 10 minutes (maximum 5 verification attempts), delivered via email until DLT SMS templates are approved.
- **Institutional structure & status gaps (M2/M9):** Student section transfers take effect from M2 with session history preserved (`G-07`), while year-end promotion/graduation defaults to M9 unless requested earlier (`Q-08`); in-charge student profile edits are field-audited (`G-08`); attendance statuses are configurable from M2 (`G-09`).
- **Malware scanning status (M3 / M6, `Q-07`):** Implement the storage/upload malware scanning port (`MalwareScannerPort`) in code, but keep live upload scanning marked **`BLOCKED`** until the owner selects or approves a Windows malware scanner (`Q-07`). Never claim live malware scanning works without an installed scanner.
- **Import recovery (`ADDITIONS TO v2 -> PART H.3`, M3):** A failed or interrupted import can be resumed or cleaned up from import history without creating duplicate student rows; the SHA-256 file hash + mapping + scope idempotency key prevents duplicate application on re-run.

---

## 4. Auto-Assignment, Neutral Wording, Ratios & Dashboard Lists (`D-28`–`D-31`, `PART J.5`, `H.5`–`H.7`)

- **Timetable auto-assignment (`D-31`, `Q-06`, M4):** Publishing a timetable assigns each generated session strictly to the faculty member named in its timetable slot. No other automatic faculty assignment exists without explicit owner approval.
- **Auto-generated response (`G-05`, `Q-05`, M5):** Proposed default reading is automatic submission receipts, absentee emails, and generated workbooks. **`PLAN-M5` is blocked until the owner answers `Q-05`**.
- **Absentee ratio & Period transition ratio formulas (`D-29`, `PART J.5`, M5–M7):**
  - `Absentee ratio (per session) = Ab / Total strength × 100` (excluding cancelled sessions; OD and Excused reported separately and never counted as absent).
  - `Present ratio (per session) = Pr / Total strength × 100`.
  - `Absentee ratio (per period across range) = total absent in that period / total strength in that period`.
  - `Period transition ratio (per period) = transition exceptions in period n / students present in period n-1 × 100` (shown only when a prior eligible session exists).
  - `Daily transition ratio = students with >= 1 transition exception that day / students present in >= 1 session that day × 100`.
  - Every displayed ratio includes its numerator, denominator, and date range, verified by Test Vectors `17` and `18` (`PART J.6`).
- **Neutral transition terminology (`D-30`, `Q-04`, M6–M7):** User-facing labels must use `"Period transition ratio"` and `"Period transition: review needed"` — never `"bunk"` or `"bunk ratio"` unless the owner explicitly overrides `D-21` / `D-30` in chat.
- **Dashboard action lists alongside charts (`ADDITIONS TO v2 -> PART H.7`, M7):** Alongside the 15 real-data charts, dashboards must provide synchronised lists sharing the active filters and export engine (`AT-37`, `AT-41`):
  1. Students below `75%` (shortage list) showing affected subjects and sessions still needed.
  2. Students below `65%` (not eligible list).
  3. Students in condonation range (`65%` to under `75%`).
  4. Daily absentee count per day (table paired with bar chart).
  5. Faculty submission completion list (expected vs submitted sessions, marking overdue sessions).

---

## 5. Common Report Mailbox (`D-28`, `Q-03`, M8) & Production Health (`G-10`, M9)

- **Common report mailbox (`D-28`, M8):** Main Admin can save and confirm one or more shared report mailbox addresses (institution-wide or per-department scope) alongside Principal and HOD recipients (`AT-31`–`AT-36`). By default, the common mailbox receives every period report in its scope with the same content as the Principal's email (including roll numbers and full names, never parent contact details per `D-27`). The owner must confirm before M8 build whether to keep names/roll numbers or switch the shared inbox to `"counts only"` (`Q-03`).
- **Production health check (`G-10`, M9):** In production, `GET /api/v1/health` exposes only `up` / `down` per dependency (PostgreSQL, Redis, SMTP/Mailpit, Storage) without internal host, path, or latency internals; detailed telemetry remains restricted to non-production/development environments.

---

## 6. Release 1 Explicit Exclusions (`PART H.11`, Marked `OUT` in Feature Chart)

The following 14 items are explicitly out of scope for MVP Release 1 (`PART H.11`) and must never be implemented without a confirmed scope change:
1. Biometric hardware capture and face recognition.
2. Continuous GPS tracking (one-time geofence check deferred to a later release).
3. QR code and PIN student self check-in.
4. Card readers (smart-card / RFID / NFC).
5. Online-class attendance import from Microsoft Teams or Zoom.
6. Guardian portal and active parent notifications (only the M1 consent model is built; alerts stay disabled under `D-09`).
7. Enterprise Single Sign-On (SAML / OIDC SSO; deferred under `D-14`).
8. Bi-directional SIS or ERP synchronisation (deferred under `D-16`).
9. Native iOS/Android mobile apps (PWA only per `D-19`).
10. Regional Indian-language UI translations (Unicode names are preserved, UI stays English).
11. Staff attendance tracking.
12. Payroll, fees, examinations, learning content, library, hostel, or transport modules.
13. Automatic `"bunker"` labels and any automatic disciplinary action from computed signals.
14. Automatic absence marking derived from an unsubmitted / missing register (`AT-13`).


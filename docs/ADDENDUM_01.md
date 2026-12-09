# ADDENDUM 01: recipients, exports, attendance views and real data (version 1.1)

This addendum changes `docs/BUILD_PLAN.md` (version 1.0). Where the two disagree, this addendum wins. Read it with `AGENTS.md`. The milestone mapping is in section 9 below.

---

## 1. What changes and why

| Topic | Version 1.0 | Version 1.1 (this addendum) |
|---|---|---|
| Absentee emails | Period reports to HOD and Principal. Principal got a daily digest by default (D-07). | After every submission, the absentee list goes to the Principal and to the HOD of that department. Recipient addresses are entered once, saved, and sent to by default. |
| Recipient addresses | Implied fixed roles. No settings screen. | Stored addresses, managed by Main Admin (institution-wide) and by each HOD (own department). Verified before first use. |
| Excel downloads | Reports listed; no export catalogue or filters. | Export from every report and dashboard, with filters, date presets and clear totals. |
| Attendance views | Dashboard catalogue only. | Every view type listed in section 4, each with its formula. |
| Charts | Chart catalogue. Data source not required to be real. | Every chart and number is computed from attendance records. No mock or sample data in production. Enforced by tests and a CI guard. |

---

## 2. Absentee emails to the Principal and HOD (FR-RCP)

### 2.1 Recipient settings

| ID | Requirement |
|---|---|
| RCP-01 | Main Admin has a settings screen "Attendance email recipients" with: the Principal's address list, and one or more HOD addresses per department. The HOD of a department may edit that department's HOD addresses. |
| RCP-02 | Addresses are stored in the database. They are not stored in code, environment files or seed data, and they survive restarts and redeployments. |
| RCP-03 | Each address needs a confirmation step. The system emails a one-time link (valid 72 hours). The address receives attendance emails only after the link is clicked. Until then the screen shows "Pending confirmation" and the address is not used. |
| RCP-04 | Each recipient has a frequency setting. Default: **Every submission**. Other options: "One email per period slot, covering all sections" and "One daily summary". The default is used when no choice is made. |
| RCP-05 | Scope: the Principal receives submissions from all departments. An HOD receives submissions only from sections of their own department. Enforced server-side. |
| RCP-06 | Any change to a recipient (add, edit, pause, remove, confirmation) writes an audit event with actor, old value, new value and time. |
| RCP-07 | A "Send test email" button sends a clearly marked test message to one address. |
| RCP-08 | Pausing a recipient requires a reason. A paused recipient receives nothing and the pause is visible on the settings screen. |
| RCP-09 | An address that bounces is marked "Delivery failing" on the settings screen and in-app alerts go to Main Admin. Attendance is unaffected. |

### 2.2 What each email contains

| ID | Requirement |
|---|---|
| RCP-10 | Sent after every submitted session. Default on, including sessions with zero absentees (the email then says "No absentees"). |
| RCP-11 | Subject: `[AttendPro] {DeptCode}-{Section} P{period} {SubjectCode} {DD-MMM-YYYY}: {absent} absent of {total}`. |
| RCP-12 | Body: department, section, subgroup if any, subject, faculty name, date, period, submitted time, total, present, absent, percentage present (two decimals), then the absentee table (roll number, full name, status). |
| RCP-13 | The body contains no parent contact details. Parent details are never in the email body or in the default attachment. |
| RCP-14 | Attachment: the period workbook (`{DeptCode}_{Section}_P{period}_{SubjectCode}_{YYYY-MM-DD}_v{revision}.xlsx`), as defined in BUILD_PLAN section 12.1. Attachment limit 10 MB. |
| RCP-15 | A link in the email opens the register in the app. The link requires sign-in and checks scope again. |
| RCP-16 | Each submission sends one email per recipient. A correction sends one email, marked "CORRECTION", listing the changed students and the new absentee list. It never sends a duplicate of the original. |
| RCP-17 | Emails are sent within 60 seconds of submission under normal load. Sending runs in a background job and never blocks the submission. |
| RCP-18 | Each send writes a delivery record: recipient, session, revision, sent time, provider status. Visible to Main Admin, and to the HOD for their own department. |
| RCP-19 | Failed sends retry with backoff, up to 5 attempts, then the failure is shown on the delivery screen with a manual retry button. |

### 2.3 Volume note (for the operator's decision)

At the assumed scale (about 1,000 sessions on a working day), "every submission" means about 1,000 emails a day to the Principal, around 125 per period slot. This is the default because the institution asked for it. The frequency setting in RCP-04 lets the Principal choose "one email per period slot" (eight a day) or "one daily summary" at any time. Log the operator's choice as a decision in `docs/DECISIONS.md`.

---

## 3. Excel and CSV exports (FR-EXP)

| ID | Requirement |
|---|---|
| EXP-01 | Every report and dashboard has an Export button with three formats: Excel (`.xlsx`, default), CSV, PDF. |
| EXP-02 | Export types, each with its own worksheet layout: (a) **Class attendance totals** per section for the chosen range; (b) **Period-wise register** (one row per student, one column per period, with the status per cell); (c) **Daily summary** (one row per section per day); (d) **Student totals** (one row per student, overall and per subject); (e) **Subject totals**; (f) **Absentee list** for the range; (g) **Period transitions** for the range; (h) **Eligibility list**; (i) **Total class attendance** workbook (see EXP-08). |
| EXP-03 | Filters: department, section, subgroup, subject, faculty, student, and the date presets in section 4. Filters combine. |
| EXP-04 | **Reconciliation.** For the same filters, the exported totals equal the on-screen totals and a direct database count. This is an automated test (AT-37). |
| EXP-05 | Small exports (under 5,000 rows) download immediately. Larger exports run as a background job and provide an expiring link (24 hours) when ready. |
| EXP-06 | Every export has a header block: institution name, report type, filters, date range, policy version, generated time, generated by. |
| EXP-07 | Numbers are stored as numbers. Percentages are fractions with percent format. Text cells are protected against formula injection (BUILD_PLAN section 7). |
| EXP-08 | The **Total class attendance** workbook has four sheets: `Summary` (one row per section: sessions conducted, average percentage, students at or above 75%, students below 75%); `Students` (one row per student with overall percentage and each subject); `Subjects` (one row per subject with conducted sessions and percentage); `Daily` (one row per day with the total present, absent and percentage). |
| EXP-09 | Exports respect scope. An HOD's export contains only their department. Scope is checked at generation time, not at display time. |
| EXP-10 | Each export writes an audit event: who, what type, filters, row count, format, time. |

---

## 4. Attendance views and formulas (FR-VIEW)

These are the views the app must provide. They answer the question "what types of attendance do we have, and how do I check the ratios?" Each uses the calculation rules in BUILD_PLAN section 5.

| View | Period covered | Used for |
|---|---|---|
| Period-wise | One period (P1 to P8) on one date, or across a range | Finding which period has the most absences |
| Daily | One calendar day, all periods | Today's total present, absent and percentage |
| Weekly | Monday to Saturday of one week | Week totals |
| Fortnight (rolling) | Last 14 calendar days, including today | Default fortnight view |
| Fortnight (teaching days) | Last 14 scheduled teaching days | Same as above, skipping holidays |
| Fortnight, first half | 1st to 15th of the month | The "first half" of the month |
| Fortnight, second half | 16th to the last day of the month | The "second half" of the month |
| Monthly | One calendar month | Month totals |
| Semester-to-date | Start of the term to today | Running total for eligibility |
| Subject-wise | One subject, all its sessions in the range | Subject percentages |
| Student-wise | One student, every subject | Personal record and calculator |
| Section-wise | One section | Section comparison |
| Department-wise | One department | HOD view |
| Institution-wide | All departments | Principal view |
| Eligibility band | Semester-to-date, by policy | Counts and percentages of students in each band |

The date presets (used by filters and exports) are: today, this week, last 14 days, this fortnight (first or second half), this month, last month, this term, custom range.

**Interpretation to confirm.** "Fourth night first night" was read as the fortnight split into the 1st to 15th and the 16th to month-end. If the institution means something else, change the row in this table and log it as a decision.

---

## 5. Charts and numbers from real data only (FR-REAL)

| ID | Requirement |
|---|---|
| REAL-01 | Every number, chart and table is computed from stored attendance records, or from aggregates refreshed from them. No constant, sample, placeholder or hard-coded value may appear in any code path used by a non-test environment. |
| REAL-02 | When a scope has no submitted sessions in the chosen range, show an empty state: "No attendance has been submitted for this range yet." Do not draw a chart, and never show zeros or sample bars. |
| REAL-03 | **Percentage of students.** Band charts show the count and the percentage of students in the scope, with the denominator printed beside the chart (for example "7,412 students in scope"). |
| REAL-04 | **Required chart types.** Bar: section percentage ranking, department comparison, subject percentages. Pie or donut: status split for a chosen range (Present, Absent, Late, On Duty, Excused, Left early), and student bands. Stacked bar: status per period. Line: daily or weekly trend, and period drop-off across P1 to P8. Area: rolling fortnight. Heatmap: weekday by period. |
| REAL-05 | Each chart has a "Show data table" toggle. The table and the chart come from the same query. |
| REAL-06 | Each chart shows its scope, date range, denominator, and last refreshed time. |
| REAL-07 | Clicking a chart segment opens the matching records (drill-down), filtered to what the user is allowed to see. |
| REAL-08 | Chart values equal the export values for the same filters (AT-37) and a direct database count (AT-41). |
| REAL-09 | Charts are accessible: each has a text summary and a keyboard-operable data table alternative. |

### 5.1 Guards against mock data (CI)

| ID | Requirement |
|---|---|
| GUARD-01 | Seed and sample data live only in `infra/seed/` and `**/__fixtures__/`. Production builds must not import them. A build fails if they are imported. |
| GUARD-02 | A CI check searches `apps/web/src`, `apps/api/src` and `apps/worker/src` for mock-data markers (for example `mockData`, `sampleData`, `dummy`, `fakeData`, `lorem`, `placeholderChart`) and fails the build on a match. Tests and seed folders are excluded. |
| GUARD-03 | Non-production environments show a visible "DEMO DATA" banner on every page when demo seed data is loaded. Production shows no banner and must contain no seed rows, checked by a script at deploy time. |
| GUARD-04 | Dashboards and exports read from the same source tables. Any cached aggregate records the time it was built and is marked stale after a new submission until refreshed. |

---

## 6. Data additions

| Table | Purpose | Key fields |
|---|---|---|
| `NotificationRecipient` | Saved absentee-email recipients | id, scope (INSTITUTION or DEPARTMENT), department_id (nullable), role (PRINCIPAL or HOD), email, status (PENDING, ACTIVE, PAUSED, FAILING, REMOVED), frequency (EVERY_SUBMISSION, PER_PERIOD_SLOT, DAILY_SUMMARY), pause_reason, confirmed_at, created_by, updated_at |
| `RecipientConfirmation` | One-time confirmation links | id, recipient_id, token_hash, expires_at (72 hours), used_at |
| `EmailDelivery` | Each send | id, recipient_id, session_id, revision, kind (ABSENTEE, CORRECTION, NO_ABSENTEES, DIGEST, TEST), status, provider_message_id, attempts, sent_at |
| `ExportJob` | Each export | id, requested_by, type, filters_json, format, row_count, status, file_ref, expires_at, created_at |

Store only the hash of confirmation tokens. Use the same row-level security and audit rules as all other tables.

---

## 7. Decisions added (log in `docs/DECISIONS.md`)

| ID | Decision | Default used now | Supersedes |
|---|---|---|---|
| D-22 | Absentee email frequency | Every submission, for the Principal and the HOD | D-07 |
| D-23 | Zero-absentee submissions | Send "No absentees" email | None |
| D-24 | Recipient confirmation | Required before first send | None |
| D-25 | Default export format | Excel | None |
| D-26 | Fortnight halves | 1st to 15th and 16th to month-end | None |
| D-27 | Absentee email content | Roll number and full name; no parent contact | None |

---

## 8. Acceptance tests (add to BUILD_PLAN section 15)

| ID | Test |
|---|---|
| AT-31 | Principal and HOD addresses entered once in settings; still present after a restart and a redeploy. |
| AT-32 | A new address receives nothing until its confirmation link is clicked; the link expires after 72 hours. |
| AT-33 | After a submission with 5 absentees, the Principal and the department HOD each get exactly one email, with the absentee table and workbook attached, within 60 seconds. |
| AT-34 | A submission with zero absentees sends one "No absentees" email to each active recipient. |
| AT-35 | A correction sends one "CORRECTION" email listing the changed students. No duplicate email is sent. |
| AT-36 | The HOD of CSE receives no emails about CAC sections. |
| AT-37 | A class totals export for a fortnight matches the dashboard totals and a direct database count, to the same numbers. |
| AT-38 | An HOD's export contains only their department's rows; an audit event is written. |
| AT-39 | A scope with no submitted sessions shows the empty state; no chart is drawn and no zeros or placeholder bars appear. |
| AT-40 | The CI guard fails the build when a mock-data marker is added to `apps/web/src`, `apps/api/src` or `apps/worker/src`, and when a seed module is imported by a production build. |
| AT-41 | With a known test dataset (defined in test code, not production code), the pie, bar and percentage figures equal the expected values written in the test. |

---

## 9. Milestone changes

| Milestone | Add from this addendum |
|---|---|
| M0 | GUARD-01 and GUARD-02 in CI from the first pipeline run. The `DEMO DATA` banner (GUARD-03) is part of the layout. |
| M1 | Role checks for the recipient settings screen (Main Admin institution-wide, HOD own department). |
| M5 | Nothing new. Submission must enqueue the email jobs (RCP-17). |
| M7 | REAL-01 to REAL-09, the attendance views in section 4, and the chart types in REAL-04. AT-39 and AT-41. |
| M8 | RCP-01 to RCP-19 (recipients, confirmation, emails, delivery log), EXP-01 to EXP-10 (exports), AT-31 to AT-38 and AT-40. |
| M9 | Re-run the mock-data guard and the reconciliation tests (AT-37, AT-41) on the load-test dataset. |

---

## 10. Definition of done for this addendum

- Every RCP, EXP, VIEW and REAL requirement has a test that is named in `docs/STATUS.md`.
- No mock or sample data is reachable from a production build. The CI guard runs on every commit.
- The charts and exports for the same filters agree with each other and with the database.
- The operator has confirmed D-22 to D-27, or the defaults are marked "DEFAULT, not yet confirmed" in `docs/DECISIONS.md`.

# BUILD_PLAN.md: AttendPro build plan for the coding agent

Read `AGENTS.md` first. This file is the working plan. Where it differs from the SRS PDF on scale or sizing, this file wins. Requirement IDs (FR-*, NFR-*, AT-*) refer to `AttendPro_SRS_PRD_v1.0.pdf`.

---

## 1. Scope for release 1

**In scope**

- Departments, programmes, academic years, semesters, sections, subgroups (Batch A and B), subjects, subject offerings and faculty allocations.
- Accounts for Main Admin, Principal, HOD, Faculty In-charge, Subject Faculty, Student and Auditor, with scoped role assignments.
- Excel and CSV import of students, faculty, subjects and allocations, with preview, validation and an error workbook.
- Weekly Monday to Saturday timetable with period templates, versions, conflict detection, session generation, substitutions and an ICS feed.
- Attendance register with Rapid and Explicit modes, Select All, explicit statuses, submission receipts, edit window and locking.
- Corrections with approval and revisions, leave and On-Duty workflow, period-transition detection with a review queue.
- Policy engine: percentages, eligibility bands, shortage calculator.
- Dashboards for every role, and a student portal.
- Excel reports: per-period (to HOD and Principal), daily class workbook, end-of-day master workbook, fortnight, monthly, semester, eligibility export.
- Email delivery with tracking and retries; SMS and WhatsApp through adapters (mocked in development).
- Offline drafts for faculty (basic).

**Out of scope for release 1**

Guardian portal (adapter and consent model only), QR and PIN check-in, geofence, card readers, biometrics, face recognition, single sign-on, SIS/ERP sync, meeting-tool import, native apps, Indian-language UI strings, staff attendance, payroll, fees, examinations, learning content.

---

## 2. Users and scale

These are working assumptions. Replace them with the institution's real figures before launch (decision D-17).

| Group | Assumed count | Notes |
|---|---|---|
| Students | 7,500 | About 125 sections of about 60 students each |
| Faculty accounts | 650 | Subject faculty; class in-charges are a role on these accounts |
| HODs and deputies | 60 | About 6 to 20 departments, with delegates |
| Principal, admins, exam office | 50 | Small, mostly read-heavy |
| **Total accounts** | **about 8,260** | "More than 8,000" |
| Guardians | Not counted | Opt-in, later release |

Departments in the seed data: CAC, CSE, ECE, MECH, COMM, BBA (synthetic).

---

## 3. Derived load and capacity targets

| Quantity | Calculation | Design figure |
|---|---|---|
| Sections | 7,500 students divided by about 60 | 125 |
| Sessions per day | 125 sections x 8 periods | Up to 1,000 |
| Sessions per week | 1,000 x 6 working days | Up to 6,000 |
| Attendance records per day | 1,000 sessions x about 60 students | Up to 60,000 |
| Attendance records per term | 6,000 sessions per week x 20 teaching weeks x 60 | About 7.2 million |
| Attendance records per year | Two terms, about 40 teaching weeks | About 14.4 million; plan for 20 million including revisions |
| Peak submissions | All sections share each period start time | 125 in the first 15 minutes; design for 300 in 10 minutes |
| Concurrent active users at peak | About 25% of 8,260 accounts | Plan for 2,000; load-test at 4,000 |
| API load | Dashboards refresh every 60 s; registers autosave every 20 s | Sustained 200 requests per second; burst 500 |
| Period report emails if each period goes to HOD and Principal | 1,000 sessions x 2 recipients | 2,000 emails per working day; this is why a digest is the default |
| Report storage | About 80 KB per workbook x 1,000 per day | About 80 MB per day; about 10 GB per year |
| Absence SMS if parent alerts are on | 60,000 records x 8% absent (assumed) | About 4,800 SMS per day |
| Login peak | 08:45 to 09:00 | About 3,000 sign-ins in 15 minutes |
| Initial roster import | 7,500 rows across department files | Must complete in under 5 minutes |

**Campus network rule.** Many users share one public IP address behind campus NAT. Rate limits must be applied per account and per action, with a generous per-IP ceiling. A per-IP limit alone will lock out whole departments.

---

## 4. Non-functional targets

| Area | Target |
|---|---|
| Dashboard and detail queries | 95th percentile under 2 s at 4,000 concurrent users |
| List queries | 95th percentile under 1 s |
| Submit request, server side | 95th percentile under 400 ms, excluding background jobs |
| Submit, end to end on a phone | Under 3 s |
| Availability | 99.5% per month; 99.9% during academic hours as a stretch goal |
| Planned maintenance | Outside 07:00 to 19:00, Monday to Saturday |
| Recovery point objective | 15 minutes or less (continuous WAL archiving) |
| Recovery time objective | 4 hours or less; restore drill every quarter |
| Cross-scope access | Zero in automated tests |
| Accessibility | WCAG 2.2 AA on core journeys |
| Browsers | Latest two of Chrome, Edge, Firefox and Safari; Android WebView; iOS Safari |
| Devices | Works at 360 px width; Android phones with 2 GB RAM |
| Email authentication | SPF, DKIM and DMARC pass for the sending domain |

---

## 5. Calculation rules and test vectors

Implement these in `packages/domain` exactly as written. Use the abbreviations below.

Pr = present, Ab = absent, Lt = late, Le = left early, OD = on-duty or approved medical leave, Ex = excused. t = threshold as a fraction. T = sessions conducted, A = attended units.

```
Eligible  = Pr + Ab + Lt + Le
            + OD   (only if OD_mode is "attended" or "absent")
            + Ex   (only if Ex_mode is "attended" or "absent")

Attended  = Pr + Lt x w_late + Le x w_leftearly
            + OD   (only if OD_mode is "attended")
            + Ex   (only if Ex_mode is "attended")

Percent   = Attended / Eligible x 100
            If Eligible = 0, return "No data". Never return 0 or 100 for it.

Always excluded: CANCELLED sessions, NOT_RECORDED entries, unsubmitted (Missing) sessions.

Defaults: w_late = 1.0, w_leftearly = 1.0, OD_mode = attended, Ex_mode = excluded.

Dashboard status:   Safe if >= 80;  Warning if 75 to < 80;  Shortage if < 75.
Eligibility:        Eligible if >= 75;  Condonation review if 65 to < 75;  Not eligible if < 65.
                    All bands are policy values, not constants.

Classes needed to reach t   = max(0, ceil((t x T - A) / (1 - t)))
Classes that can be missed  = max(0, floor(A / t - T))
```

Comparisons are inclusive at the threshold: exactly 75.00 is eligible.

**Test vectors (each must be a unit test)**

| # | Input | Expected |
|---|---|---|
| 1 | Pr 70, Ab 5 | 93.33 |
| 2 | Pr 65, Ab 10 | 86.67 |
| 3 | Pr 40, Lt 5, Ab 5, w_late 0.8 | 88.00 |
| 4 | Pr 40, Lt 5, Ab 5, w_late 1.0 | 90.00 |
| 5 | Pr 60, OD 5, Ab 10, OD attended | 86.67 |
| 6 | Pr 60, OD 5, Ab 10, OD excluded | 85.71 |
| 7 | Pr 75, Ab 25 | 75.00, eligible (boundary inclusive) |
| 8 | Pr 74, Ab 26 | 74.00, condonation review |
| 9 | 100 sessions, one of them CANCELLED | The cancelled session is not in the denominator |
| 10 | One session Missing (not submitted) | No effect on the denominator; shown as Missing |
| 11 | T 40, A 28, t 0.75 | Need 8; can miss 0 |
| 12 | T 40, A 34, t 0.75 | Need 0; can miss 5 |
| 13 | T 100, A 74, t 0.75 | Need 4; can miss 0 |
| 14 | Period 1: absent {x1..x5}. Period 2: absent {x1..x5, y1..y5}, where y1..y5 were present in Period 1 | Full-day absentees: 5. Transition exceptions: y1..y5, by student ID |
| 15 | Absent in Period 1, present in Period 2 | Category "Arrived after earlier absence". Not a transition exception |
| 16 | Eligible = 0 | "No data" |
| 17 | Two submissions for the same session with the same idempotency key | One stored result; second call returns the original receipt |

Check for vector 13: attending the next 4 sessions gives 78 of 104, which is 75.0%.

---

## 6. Domain model and database

### 6.1 Enumerations

Role: MAIN_ADMIN, PRINCIPAL, HOD, INCHARGE, FACULTY, STUDENT, GUARDIAN, AUDITOR, EXAM_CELL.
SessionStatus: SCHEDULED, OPEN, DRAFT, SUBMITTED, LOCKED, REOPENED, CANCELLED.
AttStatus: PRESENT, ABSENT, LATE, LEFT_EARLY, EXCUSED, OD, NOT_RECORDED.
MarkingMode: RAPID, EXPLICIT. Subgroup: ALL, A, B. SessionType: THEORY, PRACTICAL, TUTORIAL, SEMINAR, ONLINE, SPECIAL.

### 6.2 Starting schema (Prisma)

This is a starting point. Expand it using the same conventions.

```prisma
enum Role { MAIN_ADMIN PRINCIPAL HOD INCHARGE FACULTY STUDENT GUARDIAN AUDITOR EXAM_CELL }
enum SessionStatus { SCHEDULED OPEN DRAFT SUBMITTED LOCKED REOPENED CANCELLED }
enum AttStatus { PRESENT ABSENT LATE LEFT_EARLY EXCUSED OD NOT_RECORDED }
enum MarkingMode { RAPID EXPLICIT }
enum Subgroup { ALL A B }
enum SessionType { THEORY PRACTICAL TUTORIAL SEMINAR ONLINE SPECIAL }

model Department {
  id       String    @id @default(uuid()) @db.Uuid
  code     String    @unique
  name     String
  status   String    @default("ACTIVE")
  sections Section[]
}

model User {
  id              String           @id @default(uuid()) @db.Uuid
  institutionalId String           @unique
  fullName        String
  email           String?          @unique
  phone           String?
  passwordHash    String?
  mfaSecretRef    String?
  status          String           @default("INVITED") // INVITED | ACTIVE | LOCKED | SUSPENDED | DEACTIVATED
  roles           RoleAssignment[]
  createdAt       DateTime         @default(now())
}

model RoleAssignment {
  id        String    @id @default(uuid()) @db.Uuid
  userId    String    @db.Uuid
  user      User      @relation(fields: [userId], references: [id])
  role      Role
  scopeType String    // INSTITUTION | DEPARTMENT | SECTION | SUBJECT_OFFERING | SELF
  scopeId   String?   @db.Uuid
  validFrom DateTime  @default(now())
  validTo   DateTime?
  reason    String?
  @@index([userId])
}

model Section {
  id             String       @id @default(uuid()) @db.Uuid
  departmentId   String       @db.Uuid
  department     Department   @relation(fields: [departmentId], references: [id])
  programme      String
  year           Int
  semester       Int
  name           String       // "A", "B"
  code           String       @unique // "CAC-A"
  inchargeUserId String?      @db.Uuid
  enrollments    Enrollment[]
  @@unique([departmentId, programme, year, semester, name])
}

model Student {
  id                 String       @id @default(uuid()) @db.Uuid
  userId             String?      @unique @db.Uuid
  admissionNo        String       @unique // institution-wide key
  rollNo             String       // unique within section scope; store as text
  fullName           String
  email              String?
  phone              String?
  parentName         String?
  parentPhone        String?
  parentPhoneConsent Boolean      @default(false)
  enrollments        Enrollment[]
}

model Enrollment {
  id            String    @id @default(uuid()) @db.Uuid
  studentId     String    @db.Uuid
  student       Student   @relation(fields: [studentId], references: [id])
  sectionId     String    @db.Uuid
  section       Section   @relation(fields: [sectionId], references: [id])
  subgroup      Subgroup  @default(ALL)
  effectiveFrom DateTime
  effectiveTo   DateTime?
  @@index([sectionId, subgroup])
}

model TimetableVersion {
  id            String    @id @default(uuid()) @db.Uuid
  status        String    // DRAFT | VALIDATED | PUBLISHED | SUPERSEDED
  effectiveFrom DateTime
  authorId      String    @db.Uuid
  approverId    String?   @db.Uuid
  publishedAt   DateTime?
  entries       TimetableEntry[]
}

model TimetableEntry {
  id          String      @id @default(uuid()) @db.Uuid
  versionId   String      @db.Uuid
  version     TimetableVersion @relation(fields: [versionId], references: [id])
  sectionId   String      @db.Uuid
  subgroup    Subgroup    @default(ALL)
  weekday     Int         // 1 = Monday ... 6 = Saturday
  periodNo    Int
  subjectId   String      @db.Uuid
  facultyId   String      @db.Uuid
  roomId      String?
  sessionType SessionType
  validFrom   DateTime
  validTo     DateTime?
  @@index([sectionId, weekday, periodNo])
}

model AttendanceSession {
  id          String        @id @default(uuid()) @db.Uuid
  sectionId   String        @db.Uuid
  subgroup    Subgroup      @default(ALL)
  subjectId   String        @db.Uuid
  facultyId   String        @db.Uuid
  sessionDate DateTime      @db.Date
  periodNo    Int
  status      SessionStatus @default(SCHEDULED)
  markingMode MarkingMode   @default(RAPID)
  lockAt      DateTime?
  submittedAt DateTime?
  submitKey   String?       @unique // idempotency key of the accepted submission
  version     Int           @default(0)
  records     AttendanceRecord[]
  @@unique([sectionId, subgroup, sessionDate, periodNo])
  @@index([facultyId, sessionDate])
}

model AttendanceRecord {
  id         String            @id @default(uuid()) @db.Uuid
  sessionId  String            @db.Uuid
  session    AttendanceSession @relation(fields: [sessionId], references: [id])
  studentId  String            @db.Uuid
  status     AttStatus         @default(NOT_RECORDED)
  isLocked   Boolean           @default(false)
  lockReason String?
  remark     String?
  revision   Int               @default(1)
  updatedAt  DateTime          @updatedAt
  revisions  AttendanceRevision[]
  @@unique([sessionId, studentId])
  @@index([studentId])
}

model AttendanceRevision {
  id         String    @id @default(uuid()) @db.Uuid
  recordId   String    @db.Uuid
  record     AttendanceRecord @relation(fields: [recordId], references: [id])
  revision   Int
  oldStatus  AttStatus
  newStatus  AttStatus
  actorId    String    @db.Uuid
  approverId String?   @db.Uuid
  reason     String
  createdAt  DateTime  @default(now())
  @@index([recordId])
}
```

Other models, written to the same conventions: Subject, SubjectOffering, FacultyAssignment, PeriodTemplate, Holiday, CorrectionRequest, LeaveRequest, ImportJob, ImportRow, ImportMapping, ReportJob, ReportArtifact, ReportRecipient, DeliveryEvent, Notification, NotificationPreference, Policy, Consent, AuditEvent, RetentionRun.

### 6.3 Constraints and rules

- Primary keys are UUIDs. Roll number and admission number are business keys, never primary keys.
- Roll number is unique within a section (and subgroup where it applies). Enforce this in a transactional service check and in a database index where the partition scope allows it.
- `attendance_records` is unique on (session, student). Enforce it in the database.
- Enrolments for one student may not overlap in mutually exclusive sections. Enforce with an exclusion constraint.
- Timetable entries may not overlap for the same faculty member, room or section within effective dates.
- Store timestamps in UTC and keep the institution timezone alongside each scheduled local time.
- No hard deletes on attendance, identity or academic history. Archive or anonymise.
- Partition `attendance_records` by term using declarative range partitioning on the session date. Prisma does not manage partitions, so write that step as a raw SQL migration. Any partitioned table needs the partition key in its primary key, so adjust the key for that table in the same migration.
- Indexes: session date with section and subject; student attendance history; faculty schedule; department scope; report filters; audit by entity and by actor.

### 6.4 Row-level security

- The application sets the caller's id at the start of each transaction, for example with `SELECT set_config('app.user_id', $1, true)`.
- Scoped tables have RLS enabled and forced, with policies that call a `SECURITY DEFINER` function. The function checks whether the caller's active role assignments cover the row's department, section, subgroup, subject offering or student.
- Policies default to deny. Application tests run as a role without BYPASSRLS, and the test suite proves that a cross-department read returns zero rows.
- Table owners bypass RLS unless FORCE is set, so the application must connect as a non-owner role.

---

## 7. Excel and CSV import specification

**Limits.** 10 MB per file. 20,000 rows per file. 40 sheets per workbook. `.xlsx` is the primary format. `.xls` is converted on the server. `.csv` is UTF-8, with a Windows-1252 fallback. Reject password-protected files with a clear message. Strip macros and external links. Reject archive bombs (check total uncompressed size and compression ratio before parsing).

**Pipeline.** Upload (malware scan, type check, SHA-256 hash, quota) → Inspect (list sheets, detect header row in the first 30 rows, profile columns) → Map (alias dictionary, confidence, user confirmation, saved template) → Validate (required fields, formats, duplicates within the file, references to existing records) → Preview (new, update, duplicate and invalid counts; sample rows) → Commit (one transaction per batch, audit event, activation invitations queued) → Reconcile (error workbook, reconciliation totals, 24-hour rollback window).

**Header alias dictionary (extend as needed; normalise headers to lower case with punctuation and extra spaces removed before matching).**

| Canonical field | Example headers recognised | Required |
|---|---|---|
| admission_no | Admission No, Adm No, Admn No, Admission Number | Yes |
| roll_no | Roll No, Roll Number, Roll | Yes |
| full_name | Student Name, Name of the Student, Full Name | Yes, or first and last name |
| first_name, last_name | First Name, Last Name | No |
| email | Email, Email ID, Mail | No |
| student_phone | Mobile, Student Mobile, Phone | No |
| parent_name | Father's Name, Guardian Name, Parent Name | No |
| parent_phone | Parent Mobile, Guardian Mobile, Father Mobile | No |
| parent_email | Parent Email, Guardian Email | No |
| programme | Course, Programme, Degree | Yes |
| department_code | Dept, Department, Branch | Yes |
| section | Sec, Section, Division | Yes |
| year | Year, Yr, Class Year | Yes |
| semester | Sem, Semester | Yes |
| batch_group | Batch, Group, Lab Batch, Elective | No |
| status | Status, Active | No (default Active) |
| admission_year | Adm Year, Joining Year | No |

If one header matches two fields, ask the user. Never choose silently between Roll No and Admission No.

**Validation rules**

- Required fields: show the row, column, rejected value and reason.
- Admission number is unique across the institution. Roll number is unique within a section.
- Duplicates within a file: the user chooses to keep the first, keep the last, or fix the file.
- An existing record matches by admission number. Offer skip, update of permitted fields, or review. Create only when identity is unambiguous.
- Department, programme, section, year and semester must match an active record or be created through an authorised setup step.
- Phone numbers normalised to E.164. Default country code +91 (configurable). Email syntax checked; email is never required for students.
- Dates parsed with an explicit format. Ambiguous values such as 04/05/2026 show both readings and ask.
- Identifiers stored as text, so leading zeros survive.
- Names keep Unicode. Trim spaces and collapse repeated internal spaces. Never transliterate.
- Formula cells use cached values. If there is no cached value, flag the cell and invent nothing.
- Hidden sheets are listed but not selected by default.
- Text starting with `=`, `+`, `-` or `@` is stored as text and flagged.

**Commit and re-import**

- Idempotency key: file hash, mapping version and scope. Re-importing the same file shows "no changes".
- Updates change only mapped fields. Imports never change admission numbers.
- Rollback is allowed for 24 hours, but only if no attendance exists for the affected students.
- Each batch writes an import job with uploader, hash, mapping version, counts, actions and rollback events.

**Error workbook columns:** Sheet, Row, Column, Value, Problem, Suggested fix, Original row data.

**Required test fixtures:** merged title rows; leading zeros in roll numbers; Unicode names in several Indian scripts; trailing spaces; duplicate admission numbers; duplicate roll numbers within a section; the ambiguous date 04/05/2026; a formula cell without a cached value; a hidden sheet; a legacy .xls file; a Windows-1252 CSV; a 20,000-row file; a zip bomb; a macro-enabled file; a name cell containing `=HYPERLINK(...)`.

---

## 8. Timetable and session generation

- Working days default to Monday to Saturday. Period templates define each shift's periods, times, break flags and attendance-eligibility flags.
- Entries link section, subgroup, weekday, period, subject, faculty, room, session type and effective dates.
- Session types: theory, practical, tutorial, seminar, online, special.
- Practical sessions can split into Batch A and Batch B. Each batch's register shows only its own students.

**Conflict rules (block publish if hard)**

| Conflict | Severity |
|---|---|
| Faculty double-booked | Hard |
| Room double-booked | Hard |
| Section or subgroup double-booked | Hard |
| No eligible faculty assigned | Hard, unless the session type allows it |
| Invalid period (start not before end, or outside working day) | Hard |
| Student in overlapping elective groups | Warning or hard, per policy |
| Faculty above the configured weekly load | Warning |
| Session on a holiday | Information; skipped |

**Versions.** Draft → validate → publish → supersede. Concurrent saves use optimistic locking: a stale save returns `TTB_VERSION_STALE`.

**Session generation.**
- Publishing creates sessions for future dates within the academic calendar.
- A nightly job keeps 30 days of sessions ahead.
- Holidays and non-working days are skipped unless a special session is authorised (reason and approver required).
- A timetable change affects only future, unsubmitted sessions and writes a schedule-change record.
- Cancelled sessions have status CANCELLED and are excluded from every denominator.

**Substitution.** An HOD or in-charge assigns a substitute for one session or a date range. The substitute gets access only to those sessions, and access ends automatically after the last one.

**ICS feed.** One read-only URL per user, with an unguessable token. Refreshes at most every hour.

---

## 9. Attendance: states, marking and submission

**Session states**

| From | Event | To | Guard |
|---|---|---|---|
| (none) | Timetable published | SCHEDULED | Date not in the past |
| SCHEDULED | Faculty opens | OPEN | Faculty assigned to the session |
| OPEN | Save draft | DRAFT | Assigned faculty |
| OPEN or DRAFT | Submit | SUBMITTED | No NOT_RECORDED unless exception permission |
| SUBMITTED | Edit inside the window | SUBMITTED (new revision) | Same submitter; window open (default 60 min) |
| SUBMITTED | Window ends or lock point reached | LOCKED | Scheduled job |
| LOCKED | Approved correction | LOCKED (new revision) | Approval chain complete |
| LOCKED | HOD reopens | REOPENED, then SUBMITTED | Reason recorded; time limit |
| SCHEDULED | Cancelled | CANCELLED | Reason recorded |
| SCHEDULED | Period end + 15 min grace, no submission | Missing (derived, not stored) | Excluded from denominator; shown on dashboards |

Default lock point: 23:59 on the next working day, in the institution timezone.

**Marking modes**

- RAPID (default): every eligible student starts as PRESENT. Faculty change exceptions.
- EXPLICIT: every student starts as NOT_RECORDED. Each must be set.
- The mode in use is shown on the register and stored on the session.

**Register rules**

- Students with approved OD or medical leave for that session appear locked with their status and reason. Select All and bulk actions never change locked rows.
- Select All sets every eligible unlocked row to PRESENT.
- Tapping a status heading sets all eligible unlocked rows to that status.
- Multi-select, then Mark selected Absent. Bulk Absent is permission-gated.
- Keyboard: A selects all, Space toggles the focused row, arrow keys move, Enter opens the remark.
- Summary bar: Total, Present, Absent, Late, OD, Excused, Left early, Not recorded, percentage present.
- Before submit: a confirmation sheet lists every absent roll number and name, and the user confirms the counts.
- Submit is blocked while NOT_RECORDED > 0, unless the user has the exception permission.

**Submission**

- Request: `POST /api/v1/sessions/{id}/submit` with an `Idempotency-Key` header (UUID), `expectedVersion`, `mode`, `confirmed: true` and the records.
- The write is atomic: records, revisions if any, session status and the audit event commit together. Report jobs are queued after commit. Submission never waits for email.
- A repeated request with the same key returns the original receipt. It creates no duplicates and emits `ATT_REPLAY` as information.
- Response includes session id, new version, submitted time and user, totals, percent present, report job id and audit event id.

**Offline drafts (basic).** The register loads into IndexedDB when the session is opened online. Edits save locally. On reconnect, the draft syncs through the normal submit path. The UI shows "Saved on this device, not yet submitted" until the server acknowledges. An offline draft never shows as finalised.

---

## 10. Period transitions

Notation: P(n-1) are students Present in the previous eligible session of the same day (Mode A; Mode B uses any earlier session that day). A(n) are students Absent in session n. OD(n) and E(n) are students on approved leave or excused in session n.

```
Transition_exceptions(n) = P(n-1) intersect A(n), minus OD(n), minus E(n)
Absent_all_day           = Absent in every session so far today
Absent_consecutive(n)    = A(n-1) intersect A(n)
Arrived_after_absence(n) = A(n-1) intersect P(n)
```

- Mode A is the default. Mode B is configurable.
- Exclude students on approved leave, students marked excused, and cancelled sessions.
- Sessions separated by a non-eligible break (for example lunch) are not compared unless policy says so.
- Late arrival and left-early are separate categories, not transitions.
- Output always carries student IDs. Counts are never the only output.
- Labels are neutral: "Period transition: review needed". Never "bunking".
- Review queue for the in-charge and HOD shows context: timetable, the earlier submitted register, leave records and prior corrections.
- Reviewer outcomes: confirmed (no change), corrected (creates a correction request), explained (leave or other context), dismissed (with a reason).
- Students are never notified automatically about a transition.
- Repeated transitions over 14 days appear in the exception report as a prompt for follow-up, never as a verdict.

---

## 11. Corrections, leave and On-Duty

**Corrections**
- Anyone authorised can request a correction with session, student, current status, requested status, reason and optional evidence.
- The original record stays unchanged until approval.
- Approval chain: subject faculty or in-charge first; HOD second. Configurable.
- Self-approval is blocked.
- Approval creates a revision (old value, new value, actor, approver, reason, time). Dependent reports are marked superseded, and the requester is notified.

**Leave and On-Duty**
- Student submits: type (event OD, sports, medical, personal leave, other), dates, periods, reason, optional attachment.
- In-charge verifies. HOD approves or rejects; a rejection needs a reason. Principal may approve special OD if configured.
- Approved OD sets the affected sessions to OD and locks them. Headcount is not changed.
- Attachments are stored privately and read through signed links that expire within 24 hours. Medical documents are visible only to the in-charge, HOD and Exam Cell.
- Students can cancel a pending request. Retrospective requests are allowed within 7 days by default.

---

## 12. Reports, Excel workbooks and notifications

### 12.1 Reports

| Report | Trigger | Default recipients | Notes |
|---|---|---|---|
| Period report | Each submitted session | HOD and Principal, every submission (D-22, Addendum 01) | Absentee list in the email body; workbook attached; recipients saved in settings |
| Daily class workbook | End of each teaching day, per section | HOD, in-charge | Summary of all periods |
| End-of-day master workbook | 17:00, or after the last period | HOD and Principal | One row per student |
| Fortnight report | Every 14 days | HOD, in-charge, student | Downloadable |
| Monthly report | First day of the month | HOD, Principal, Main Admin | Completion and totals |
| Semester report | Term close | HOD, Main Admin, Academic Office | Final eligible totals |
| Exception report | Daily digest | HOD, in-charge | Transitions, missing registers, below minimum |
| Eligibility export | On demand or term close | Exam Cell, HOD | CSV, Excel and PDF |
| Audit report | On request | Auditor, Main Admin | Events, approvals, exports |

**Per-period workbook: file name** `{DeptCode}_{Section}_P{period}_{SubjectCode}_{YYYY-MM-DD}_v{revision}.xlsx`, for example `CAC_SecA_P1_ENG101_2026-12-08_v1.xlsx`.

| Sheet | Content |
|---|---|
| 00_Summary | Department, section, date, period, subject, faculty, submitted time, total, present, absent, percent (70 of 75 shows 93.33%); institutional header |
| 01_Absentees | Roll number, name, status, remark. Guardian contact only if opted in. |
| 02_Roster | Full roster with P, A, L, OD, E statuses; filters; frozen header |
| 03_Transitions | Student ID, roll number, name, previous period and status, this period and status, category, review state. Title shows the count needing review. |
| 04_Audit | Session id, submitter, timestamps, correction count, report version (HOD and Auditor only) |
| 05_ReadMe | Policy version, report version, generated time, source revision, definitions |

**End-of-day master workbook:** 00_ReadMe, 01_Matrix (one row per student; one column per period; periods attended such as 5 of 6; daily percentage; transition flag; cumulative semester percentage), 02_Section_Totals, 03_Period_Trend (bottom summary row), 04_Transitions_Day, 05_Missing_Registers.

**Workbook rules.** Counts are numbers. Percentages are fractions with percent format. Formula-injection protection on every text cell. Each sheet's statuses sum to the total. Branding from configuration. Workbooks stream for large files. Any report can be regenerated from source and must reconcile to the stored totals.

**Delivery rules**
- Background jobs only. Never block submission.
- Idempotency key per event, recipient and channel.
- Recipients resolved when the job runs. Store a recipient snapshot in report metadata.
- Retry transient failures with exponential backoff and jitter, up to 5 attempts. Then dead-letter and alert the Main Admin.
- Attachments up to 10 MB by email. Larger files go as expiring links that require sign-in.
- Corrections create a new version and mark the old one superseded.
- Manual retry available to Main Admin with a reason.

### 12.2 Notification defaults

| Event | Channel | Recipient | Default |
|---|---|---|---|
| Session submitted | Email with period workbook | HOD | On |
| Session submitted | Email with absentee list and workbook | Principal and the department HOD (Addendum 01) | On, every submission; frequency configurable |
| Session submitted | In-app receipt | Faculty | On |
| Transition exceptions found | Email with named list | HOD and in-charge | On |
| Transition exceptions found | Count and link | Principal | On |
| Register missing after deadline | In-app and email | Faculty; HOD dashboard | On |
| End of day | Email with master workbook | HOD and Principal | On |
| Warning band reached | In-app and email | Student and in-charge | On |
| Below minimum | In-app and email | Student, in-charge, HOD | On |
| Parent absence alert | SMS or WhatsApp | Guardian who has opted in | Off until approved |
| Leave or correction decision | In-app and email | Requester | On |
| Report delivery failure | In-app and email | Main Admin | On |

SMS must use DLT-registered templates. WhatsApp uses approved templates and opt-in only. Quiet hours (default 21:00 to 07:00, institution timezone) apply to non-urgent messages. Security messages cannot be switched off. Mock both adapters in development and log what would have been sent.

---

## 13. Default decisions (use these until the institution changes them)

Each default is provisional. Record it in `docs/DECISIONS.md` with the status "DEFAULT, not yet confirmed". Only the institution can confirm a change.

| ID | Decision | Default used now |
|---|---|---|
| D-01 | Department structure | Department is the unit; one HOD per department; delegates allowed |
| D-02 | Marking mode | RAPID with confirmation; EXPLICIT available as a setting |
| D-03 | Denominator | Per subject, counting sessions; credit weighting off |
| D-04 | Status weights | Late 1.0; Left early 1.0; OD attended; Excused excluded |
| D-05 | Student identifier | Admission number is the unique key; roll number is the section label |
| D-06 | Fortnight | 14 calendar days; toggle to 14 teaching days |
| D-07 | Principal reporting | Superseded by D-22 (Addendum 01): email on every submission |
| D-08 | Named transition lists | HOD and in-charge receive names; Principal sees counts with a link |
| D-09 | Parent alerts | Off until policy and consent are approved |
| D-10 | Correction approval | Faculty first; HOD second |
| D-11 | Leave treatment | OD counts as attended; medical leave is excused |
| D-12 | Lock and reopen | Lock at 23:59 on the next working day; HOD reopens with a reason |
| D-13 | Hosting | India-region managed cloud |
| D-14 | Identity | Local accounts with invitation and one-time codes; SSO later |
| D-15 | Retention | Section 17.3 proposals |
| D-16 | Integrations | Email, SMS (DLT), WhatsApp adapters; no ERP sync in release 1 |
| D-17 | Scale | Section 2 and 3 figures |
| D-18 | Excel template | Section 7 alias dictionary |
| D-19 | Mobile approach | Progressive web app |
| D-20 | Eligibility bands | Eligible at 75; condonation review 65 to 74.99; not eligible below 65 |
| D-21 | Transition wording | "Period transition: review needed" |

---

## 14. Security checklist (verify before M9)

- [ ] Every endpoint has an authentication check and a scope check; a negative test exists for each.
- [ ] RLS is enabled and forced on scoped tables; the app role is not the table owner.
- [ ] Passwords use Argon2id; no plain text anywhere, including logs and fixtures.
- [ ] MFA enforced for MAIN_ADMIN, PRINCIPAL, HOD and AUDITOR.
- [ ] Lockout after five failures in 15 minutes; notification sent.
- [ ] Activation links are single-use and expire in 72 hours.
- [ ] Session cookies are HttpOnly, Secure and SameSite; IDs rotate at sign-in and privilege change.
- [ ] CSRF protection on state-changing requests; CORS restricted to the app origin.
- [ ] Input validated server-side with Zod schemas; parameterised queries only.
- [ ] Excel and CSV: size, row, archive-ratio and macro checks; formula neutralisation on export and import.
- [ ] Attachments: private storage, malware scan, signed links of 24 hours or less.
- [ ] Audit log is append-only; a test attempts an update and a delete and expects both to fail.
- [ ] No PII in logs; masking verified by a test.
- [ ] Secrets only from environment or secret manager; `.env` is git-ignored; secret scan clean in CI.
- [ ] Dependency scan with no critical findings; lockfile committed.
- [ ] Security headers set (CSP, HSTS, X-Content-Type-Options, frame protection).
- [ ] Error responses do not reveal stack traces or whether another user exists.
- [ ] OWASP ASVS 5.0 Level 2 checklist reviewed, with results in `docs/STATUS.md`.

---

## 15. Milestones

Work through these in order. Stop at the end of each milestone and wait for sign-off. Durations are indicative for a human team. Use them to plan the sign-off gates, not as a deadline for the agent.

### M0: Bootstrap (about 3 days)

- Build: monorepo with pnpm and Turborepo; lint, format, typecheck and test configuration; native local services with no Docker: PostgreSQL 16, Memurai Developer (Redis 7 compatible), the Mailpit binary and a local storage folder, all checked by `pnpm services:check` (section 17.6); `.env.example`; health endpoints for api and worker; CI that runs lint, typecheck, unit tests and build.
- Acceptance: `pnpm install && pnpm dev` starts web, api, worker and dependencies. `GET /api/v1/health` returns 200 with dependency status. CI is green. `docs/STATUS.md`, `docs/DECISIONS.md` and `docs/CHANGELOG.md` exist.
- Demo: start the stack; open the home page; see health OK.

### M1: Identity, roles, scope and audit (about 2 weeks)

- Build: sign-in with institutional ID or email and password; invitation activation; password policy; lockout; TOTP MFA for privileged roles; sessions with 20-minute idle and 12-hour absolute limits; session list and revoke; role assignments with scope; permission guard; RLS policies on scoped tables; append-only audit writer.
- Acceptance: AT-09 (changing an identifier in the URL to another department's record is denied, with no data in the response or logs); AT-24 (activation link older than 72 hours is rejected with a re-issue option); AT-25 (five wrong passwords lock the account for 15 minutes and notify the user); AT-27 (a guardian without consent cannot read a student record). The permission matrix in SRS section 5.5 is turned into generated tests, and all pass.
- Demo: create a Main Admin; invite an HOD; show the HOD cannot see another department.

### M2: Academic structure (about 1.5 weeks)

- Build: departments, programmes, academic years, semesters, sections with in-charge, subgroups by roll range, subjects, subject offerings, faculty allocations with effective dates, holidays.
- Acceptance: AT-01 (Main Admin creates CAC and assigns an HOD; the HOD sees CAC only, through both the API and RLS). Duplicate department codes are refused (FR-ORG-07). Subgroups split a section by roll range.
- Demo: build CAC with two sections and Batch A and Batch B.

### M3: Import centre (about 2.5 weeks)

- Build: the seven-stage pipeline in section 7; alias dictionary; saved mapping templates; error workbook; idempotency; 24-hour rollback; parser hardening with all limits.
- Acceptance: AT-02 (500-row mixed-header file: sheet and header detected, mapping suggested, preview shown, commit only after confirmation); AT-03 (duplicates and invalid sections flagged with row and column, no silent overwrite); AT-21 (formula cells without cached values produce a warning, no invented values); AT-22 (leading zeros preserved through import and export); AT-23 (`=HYPERLINK` in a name is stored as text and neutralised on export). NT-04 (malicious files are rejected). Importing 7,500 rows completes in under 5 minutes.
- Demo: upload a real-looking multi-department file; fix errors from the error workbook; commit.

### M4: Timetable engine (about 2 weeks)

- Build: period templates; Monday to Saturday grid per section and subgroup; conflict detection; draft, validate, publish and supersede; optimistic locking; session generation on publish and nightly; holidays; cancellations; substitution; ICS feed.
- Acceptance: AT-04 (faculty see the correct sessions; sessions are generated only on working days); AT-11 (a holiday on a weekday generates no session unless a special session is authorised); AT-12 (a student moving from A to B mid-term keeps old sessions with A and gets B's sessions from the effective date); AT-18 (Batch B's register shows only roll numbers in Batch B); AT-19 (a double-booked faculty member blocks publish and the conflict list is shown); AT-20 (two editors produce a version conflict, not a silent overwrite).
- Demo: build a week for one department; publish; see generated sessions on the faculty home screen.

### M5: Attendance marking (about 3 weeks)

- Build: faculty home with status chips; register loading the exact session and subgroup; RAPID and EXPLICIT modes; Select All; status-heading set-all; bulk Absent; keyboard operation; live summary; confirmation sheet; autosave every 20 seconds; atomic submit with `Idempotency-Key`; receipt; 60-minute edit window; lock job; Missing detection with 15-minute grace; basic offline drafts.
- Acceptance: AT-05 (70 of 75 present submits to 70 present and 5 absent, one record per student, receipt shows 93.33%); AT-06 (double-click or retry gives one submission and one report job); AT-13 (a missing register is shown as Missing, not as absent or zero); AT-16 (Select All leaves locked OD students unchanged); AT-26 (offline draft syncs on reconnect and shows "not yet submitted" until acknowledged); AT-30 (register opens in RAPID with all eligible students present, and submit shows the absent list). NT-01 passes: 300 submissions in 10 minutes, with 95th percentile under 400 ms.
- Demo: mark a 75-student class on a phone in under two minutes; go offline mid-register; reconnect.

### M6: Corrections, leave and transitions (about 2.5 weeks)

- Build: correction workflow with two-level approval and revisions; leave and OD workflow with private attachments and signed links; OD locks sessions; transition detection in Mode A with Mode B configurable; categories; review queue with four outcomes; neutral labels.
- Acceptance: AT-07 (present in Period 1 and absent in Period 2 without leave produces a transition naming the student by ID); AT-08 (correction after approval stores old and new values, actor, approver, reason and time, and supersedes the earlier report); AT-15 (OD for Periods 3 and 4 locks those sessions and leaves headcount unchanged). The transition worked example in test vector 14 passes.
- Demo: run the Period 1 and Period 2 example; review the transition list; approve a correction.

### M7: Policy, analytics and portals (about 3 weeks)

- Build: versioned policy; percentage and eligibility engine; shortage calculator; aggregates refreshed after submission within 60 seconds; dashboards for Main Admin, Principal, HOD, In-charge, Faculty and Student using the chart catalogue in SRS section 6.12; student portal with overall card, fortnight view (calendar or teaching days), subject breakdown, calendar, timetable, requests and own PDF or CSV download.
- Acceptance: AT-14 (a student's data export contains only permitted records); AT-17 (40 conducted, 28 attended, threshold 75% shows 8 classes needed and 0 that can be missed); AT-28 (eligibility export matches the stored policy version, with a cut-off date). Test vectors 1 to 16 pass. Every chart shows its denominator, date range and refresh time. axe reports no critical issues on core screens.
- Demo: sign in as a student; see the shortage banner; sign in as a Principal and open the department comparison.

### M8: Reports and notifications (about 2.5 weeks)

- Build: per-period workbook (sheets 00 to 05), daily class workbook, end-of-day master workbook, fortnight, monthly, semester and exception reports, eligibility export; naming; checksums and versions; superseded chain; recipient snapshots; async jobs with retries and dead letters; delivery tracking; expiring links; digest; notification templates; SMS and WhatsApp adapters (mocked in development); quiet hours; retention job; data export and erase requests.
- Acceptance: AT-10 (email provider down: attendance stays committed, the job retries, the failure is visible); AT-29 (the retention job anonymises records beyond their period and writes a run report). FR-RPT-10 holds: statuses sum to totals for every report. NT-03 passes: importing 20,000 rows completes in under 10 minutes.
- Demo: submit a session; receive the period workbook; open the master workbook; force a provider failure and show the retry.

### M9: Hardening and launch readiness (about 3 weeks)

- Build: load tests (steady 4,000 concurrent users; 300 submissions in 10 minutes; 2x burst); the security checklist in section 14; accessibility audit on core journeys; backup and restore drill; runbooks (section 17.2); seeded pilot dataset; UAT script.
- Acceptance: NT-01 to NT-08 pass. No open S1 or S2 defects. Penetration test booked with a human (see section 18). `docs/STATUS.md` lists every checklist item with evidence.
- Demo: run the load test live; restore a backup to a clean environment; show the runbook for one incident.

---

## 16. Test data and seeding

`pnpm db:seed:dev` creates a synthetic institution:

- 6 departments (CAC, CSE, ECE, MECH, COMM, BBA), with 125 sections in total and about 60 students per section (7,500 students).
- About 650 faculty accounts, one HOD per department and deputies, principal and admin accounts.
- Subjects, subject offerings and timetables Monday to Saturday across 8 periods, with lab batches.
- Names in several Indian scripts, synthetic only. Emails use the `.test` domain. Phone numbers use non-routable test ranges.
- Holidays and 4 weeks of historical attendance.
- A load-test profile (`pnpm db:seed:load`) that generates 20 weeks of attendance, about 7.2 million records, for performance tests.

No real personal data may appear in any seed, fixture, screenshot or log.

---

## 17. Deployment and operations

### 17.1 Environments and baseline

| Environment | Purpose | Data |
|---|---|---|
| Local | Development | Synthetic only |
| CI | Automated tests | Ephemeral database |
| Staging | Institutional UAT and rehearsal | Masked or synthetic; production-like configuration |
| Production | Live operation | Personal data; India-region hosting |

Starting baseline for production, to be validated by the load test in M9:
- Two API instances, each 2 vCPU and 4 GB RAM, autoscaling to four.
- Two worker instances, each 2 vCPU and 4 GB RAM.
- Managed PostgreSQL 16 with 4 vCPU, 16 GB RAM and a standby replica. Continuous WAL archiving. Daily full backups. Point-in-time recovery for at least 7 days.
- Managed Redis 7 with about 1 GB memory.
- S3-compatible object storage with lifecycle rules.
- Web application firewall and content delivery layer in front of the API.
- Infrastructure as code. Release artifacts are built and scanned in CI. No containers.

### 17.2 Monitoring and runbooks

Monitor: API 5xx rate and latency; sign-in failures; database connections, slow queries, locks, replication lag and backup age; queue depth, oldest job age and dead letters; import rejection rate; sessions submitted against expected; report and email failures and bounces; security events (privilege changes, repeated failures, unusual exports, cross-scope denials).

Alert examples: 5xx above 1% for 5 minutes; backup older than 24 hours; oldest job older than 5 minutes in working hours; submissions below 90% of expected by 10:30; report failure rate above 2% in an hour.

Runbooks required before launch: restore database and object storage from backup; recover and re-run a failed import; retry a report delivery and identify its recipient snapshot; reconcile expected sessions against submissions; disable a compromised account and revoke its sessions; roll back a release; apply a migration recovery plan; handle an access, correction or erasure request; respond to a suspected personal-data breach; rotate a credential.

### 17.3 Retention (proposals; confirm under D-15)

| Data | Proposed retention |
|---|---|
| Attendance records and revisions | Length of the academic regulation plus audit need; propose 5 years, then anonymised aggregates |
| Import source files | 90 days |
| Report artifacts | One academic year; superseded versions removed when the chain closes |
| Audit events | 7 years, under legal-hold rules |
| Application logs | 30 days |
| Security logs | 1 year |
| Medical documents | Until the decision plus 1 year, or as policy states |
| Notification logs | 1 year, then aggregated counts only |
| Offline drafts on devices | 7 days, then purged |

### 17.4 Release and rollback

- Feature flags for each new capability.
- Expand-and-contract migrations, so the previous application version still works after a migration.
- Staged rollout: a subset of users first, then everyone.
- Rollback target: 30 minutes for application changes.
- No deployments between 08:30 and 10:30 on working days.

---

## 18. Human-required inputs

The agent cannot provide these. It must ask for them at the milestone where they are first needed.

| Input | Needed by | Who provides it |
|---|---|---|
| Hosting account and region decision (D-13) | M0 | Head of IT |
| Sending domain and SMTP or email API credentials, with SPF, DKIM and DMARC records | M1 (invitations); M8 (reports) | Head of IT |
| SMS provider account and DLT registration of sender ID and templates | M8 | Head of IT and provider |
| WhatsApp provider account and template approval (only if enabled) | M8 | Institution and provider |
| Approved attendance policy (D-03 to D-06, D-10 to D-12, D-20) | M2 (defaults in use until then) | Academic Council |
| Sample roster and timetable files from each department | M3 and M4 | Registrar and in-charges |
| Logo, letterhead and report branding | M8 | Institution |
| Notice and privacy text, retention approval | M8 and launch | Data protection lead and counsel |
| Real user count and section sizes (replace section 2) | M4 | Product owner |
| Penetration test scope and vendor | M9 | Head of IT |
| UAT testers (faculty, HOD, students) | M9 | Institution |

Until an input is provided, use the default or the synthetic substitute, and mark it in `docs/DECISIONS.md` and `docs/STATUS.md`.

---

## 19. How the agent reports progress

After each milestone, update `docs/STATUS.md` with:

- Milestone and date.
- Acceptance IDs: passed, failed or not applicable, with the test name or command that proves each one.
- Requirement IDs covered (for example FR-ATT-01 to FR-ATT-27).
- Decisions taken and where they are logged.
- Known issues, ranked S1 to S4 (definitions in SRS section 16.6).
- Open questions for the human.
- The demo steps you ran and what you saw.

Then stop and wait for sign-off.

---

## 17.5 Version and image corrections (checked 9 December 2026)

These corrections apply to every milestone. They override any earlier stack note.

| Item | Finding | Required action |
|---|---|---|
| MinIO | Community Docker images and binaries were stopped in October 2025. The repository was archived in April 2026. The pinned `minio/minio` tag will not pull reliably. | Do not use MinIO. No object-storage server is needed locally: use the local-folder storage adapter (section 17.6). S3-compatible storage is used in staging and production; its provider is recorded in `docs/DECISIONS.md`. |
| TypeScript 7 | TypeScript 7.0 is stable. Its programmatic API is not stable until 7.1, so tools that import the compiler API (for example some ESLint and framework tools) may break. | Use TypeScript 7 for `tsc` checks. If ESLint, the NestJS CLI or Next.js fails under it, install the TypeScript 6 compatibility package with an npm alias, as Microsoft documents, and record the reason in DECISIONS.md. |
| NestJS 12 | Released in 2026. Requires Node.js 20.19 or newer. Its `nest upgrade` moves TypeScript to v6. | Pin NestJS 12. Confirm `nest build` and `nest start` work with the chosen TypeScript version before M1. |
| Prisma | Use the latest stable 7.x. Do not use a release candidate. | Pin the stable release. Record it in DECISIONS.md. |
| Versions in general | Version numbers in plans and agent summaries may be out of date. | At install time, read the current stable version from the npm registry (`npm view <package> version`) and record it. Do not rely on memory. |


## 17.6 Local services without Docker (owner requirement)

The owner has ruled out Docker for this project. Nothing in the project may depend on it: no Docker Compose, no containers, no Testcontainers. Install these natively on Windows.

| Service | Local install (Windows) | Check |
|---|---|---|
| Node.js 24 | Already installed | `node -v` |
| pnpm 10 | Pinned through the `packageManager` field | `pnpm -v` |
| PostgreSQL 16 | The official Windows installer, or `winget install PostgreSQL.PostgreSQL.16`. Keep port 5432. | Connect to localhost:5432 |
| Redis-compatible server | Memurai Developer. It is free for development, Redis 7.0 compatible, and installs as a Windows service. Check its licence before any production use. | Connect to localhost:6379 |
| Mailpit | The Windows static binary from its releases page. Run `mailpit.exe`. SMTP on port 1025, web UI on port 8025. | Open http://localhost:8025 |
| Storage | A local folder such as `.local-storage/` behind the storage adapter. Staging and production use S3-compatible storage through the same port. | Write and read a test file |

Rules that follow from this:

- `pnpm services:check` checks each service, prints the exact fix for any that fails, and never installs or starts anything itself.
- Connection settings live in `.env`, which is git-ignored.
- Integration tests create their own database (`attendpro_test`), run the migrations, and drop the database after the run.
- CI installs PostgreSQL and Redis natively, for example with apt on an Ubuntu runner or with Chocolatey on a Windows runner. The CI platform is recorded in DECISIONS.md.
- Production runs the Node processes on a host chosen under D-13, without containers. If the institution later requires containers, that becomes an ADR.

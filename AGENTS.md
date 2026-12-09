# AGENTS.md: AttendPro (read this first, before every task)

## What we are building

AttendPro is a web-first attendance platform for one institution with **8,000+ users**: about 7,500 students, about 650 faculty (subject faculty and class in-charges), about 60 HODs and deputies, and about 50 principal, admin and exam-office staff. Guardians (parents) are a later opt-in release.

The institution is organised as: Department (e.g. CAC) > Programme > Academic year > Semester > Section (e.g. CAC-A) > Subgroup (Batch A / Batch B / all) > Subject offering > Timetable session.

Core flows you must support:

1. Main Admin creates departments and assigns each HOD.
2. A faculty in-charge imports the class roster from Excel or CSV. Nobody types students one by one.
3. The in-charge builds a weekly Monday to Saturday timetable. Publishing it generates attendance sessions automatically.
4. Subject faculty open today's session on a phone, press "Select All" (everyone present), untick the absentees, review the absent list and submit.
5. Each submission sends the absentee list and an Excel period report to the Principal and to the HOD of that department, to recipient addresses that are saved once in settings and used by default. It also produces a transition list of students who were present in one period and absent in the next (for human review), and feeds the end-of-day workbook.
6. Students see their overall and fortnight attendance, subject breakdown and a shortage calculator.

## Read order

1. This file: the rules.
2. `docs/ADDENDUM_01.md`: version 1.1 changes. Recipient emails, exports, attendance views, real-data charts and acceptance tests AT-31 to AT-41. It overrides BUILD_PLAN.md where they differ.
3. `docs/BUILD_PLAN.md`: scale targets, data model, calculation rules, import rules, milestones M0 to M9 with acceptance tests, and default decisions. **Where BUILD_PLAN.md and the SRS PDF disagree on scale or sizing, BUILD_PLAN.md wins.** The SRS sizing (3,000 students) is superseded.
4. `docs/AttendPro_SRS_PRD_v1.0.pdf`: full requirements with IDs (FR-*, NFR-*, UC-*, AT-*, D-*). Use it for detail. Cite requirement IDs in commit messages and in `docs/STATUS.md`.

## Hard rules (never break these)

**Security**
- Every API endpoint authenticates the caller and checks scope on the server. Hiding a button in the UI is not security.
- PostgreSQL row-level security is enabled on scoped tables. The application connects as a non-owner role so RLS applies.
- No secrets, tokens, passwords, OTPs or real personal data in git, logs, fixtures or screenshots. Use `.env.example` and the synthetic seed only.
- Never log passwords, tokens, OTPs or full personal records. Mask phone numbers and emails in logs.
- Passwords use Argon2id. Browser sessions use HttpOnly, Secure, SameSite cookies, rotated at sign-in and on privilege change.
- MFA (TOTP) is required for Main Admin, Principal, HOD and Auditor roles.
- The audit log is append-only. No code path may update or delete an audit row.
- Uploaded files: enforce size and row limits, reject archive bombs, never execute macros, never fetch external links, scan for malware before parsing. When writing Excel or CSV, prefix any text cell that starts with `=`, `+`, `-` or `@` so that it is stored as text.

**Product integrity**
- Submitted attendance is never changed silently. Changes go through a correction request, then a new revision with old value, new value, actor, approver and reason.
- A missing register is not an absence. Unsubmitted sessions are shown as Missing and are excluded from the denominator.
- No mock, sample or placeholder data in any code path used outside tests. Every number and chart is computed from stored records. Seed data lives only in `infra/seed/` and fixture folders, and the CI guard in ADDENDUM_01 section 5.1 enforces this.
- Never assign motive or use words like "bunker" or "defaulter" in the UI. Use "Period transition: review needed" and "Below minimum".
- No automatic disciplinary action from any computed signal. Signals create review items only.
- No biometric capture, no face recognition, no continuous GPS tracking in release 1. One-time geofence checks are a later, optional feature.
- Guardian contact details are excluded from emailed workbooks unless the institution opts in.
- Do not invent institutional policy. Use the default values in `docs/BUILD_PLAN.md` section 13 and record each one in `docs/DECISIONS.md`. If a milestone needs a value that has no default, stop and ask the human.

**Engineering**
- No Docker. The owner has ruled it out. Nothing in the project, its scripts, CI or docs may require Docker, Docker Compose, containers or Testcontainers. If a tool needs Docker, stop and ask.
- TypeScript in strict mode. No `any` unless a comment explains why.
- Schema changes only through reviewed Prisma migrations. Never edit a database by hand.
- All calculations live in `packages/domain`, which is pure TypeScript with no I/O. Test them against the vectors in BUILD_PLAN section 5.
- Every new screen meets WCAG 2.2 AA and works with the keyboard alone.
- Adding a dependency needs a one-line justification in `docs/DECISIONS.md`.
- Never delete or skip a test to make the build pass. Never disable a security check.

## How to work

- Build one milestone at a time (BUILD_PLAN section 15). Do not start milestone N+1 until every acceptance test for milestone N passes.
- At the end of each milestone: all tests are green, the demo script runs, `docs/STATUS.md` lists what is done, what is not and known issues, and the commit message names the milestone and acceptance IDs (for example `M3: import centre, AT-02 AT-03 AT-21 AT-22 AT-23`).
- Then **stop and wait for human sign-off** before starting the next milestone.
- Write tests first for calculation, permission and state-machine code.
- Where a requirement is ambiguous, choose the option in BUILD_PLAN, log it in `docs/DECISIONS.md` and continue. Where it is a policy question with no default, ask.
- Keep commits small and focused.

## Stack (fixed unless you record an ADR in `docs/DECISIONS.md`)

- Monorepo: pnpm workspaces with Turborepo.
- `apps/web`: Next.js (App Router), React, TypeScript, Tailwind CSS, accessible component primitives (for example Radix UI). Progressive web app: service worker plus IndexedDB for offline drafts.
- `apps/api`: NestJS 12 (its CLI upgrade expects TypeScript 6; check the CLI before using TypeScript 7 in the same project, and record the result in DECISIONS.md), TypeScript, Zod validation, OpenAPI generated from the code.
- `apps/worker`: BullMQ worker process that reuses the API domain modules.
- `packages/db`: Prisma ORM, migrations, row-level-security SQL. PostgreSQL 16.
- `packages/domain`: calculations, state machines, timetable conflict detection, import mapping. No I/O.
- `packages/shared`: Zod schemas and types shared by web and API.
- Redis 7-compatible server with BullMQ: Memurai Developer locally on Windows (a native Windows service, no Docker); managed Redis in staging and production. Storage uses a port with two adapters: a local folder for development and tests, and S3-compatible object storage in staging and production. The choice is recorded in DECISIONS.md. ExcelJS for generation. A hardened Excel parser with the limits in BUILD_PLAN section 7.
- Notification channels go through adapters: email (SMTP, Mailpit standalone binary in development), SMS (DLT-aware gateway adapter, mock in development), WhatsApp (provider adapter, mock in development).
- Tests: Vitest (unit), Supertest against a local test database that the test script creates and drops (integration), Playwright (end to end), axe (accessibility), k6 (load).
- Versions: at M0, use the latest stable major of each tool, pin it in the lockfile and record it in `docs/DECISIONS.md`. Do not change a major version mid-project without an ADR.

## Folder layout

```
apps/web  apps/api  apps/worker
packages/db  packages/domain  packages/shared
scripts/   infra/seed/
docs/BUILD_PLAN.md  docs/DECISIONS.md  docs/STATUS.md  docs/CHANGELOG.md  docs/AttendPro_SRS_PRD_v1.0.pdf
```

## Commands (all must exist by M0)

`pnpm install` · `pnpm services:check` · `pnpm dev` · `pnpm db:migrate` · `pnpm db:seed:dev` · `pnpm test` · `pnpm test:int` · `pnpm e2e` · `pnpm lint` · `pnpm typecheck` · `pnpm build` · `pnpm load` (from M9)

## UX rules

- The faculty register is the most-used screen. It must work on a 360 px wide phone, with 44 px touch rows, a sticky summary bar, a Select All action and a confirmation step listing absentees before submit.
- Every screen has loading, empty, error and offline states.
- Plain language. Explain what happened and what to do next.
- Every chart shows its label, denominator, date range and last refresh time, and has a data-table alternative.
- Respect reduced-motion settings. Never use colour alone to convey status.

## Definition of done (every story)

- Tests added and passing (unit, plus integration or end to end where the story crosses a boundary).
- Negative permission tests added for any endpoint or screen that touches scoped data.
- Audit events written where the spec requires them.
- New screens checked for accessibility and keyboard use.
- Documentation and `docs/STATUS.md` updated.

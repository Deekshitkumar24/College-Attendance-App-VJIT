# CHANGELOG.md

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

# CHANGELOG.md

## 1.1.1 (9 December 2026) — M0 Bootstrap
- Initialized pnpm + Turborepo monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/db`, `packages/domain`, `packages/shared`, `infra/seed`, `scripts/`).
- Configured native Windows local services (`pnpm services:check`, no Docker), Prisma 7.10.1 with non-owner role `attendpro_app`, `GET /api/v1/health`, GUARD-01/GUARD-02/GUARD-03, GitHub Actions CI, unit/integration/Playwright smoke tests, and `docs/DECISIONS.md`.

## 1.1 (9 December 2026)
- Added ADDENDUM_01: absentee emails to the Principal and HOD after every submission, with saved and confirmed recipients; Excel and CSV exports; the full list of attendance views; charts from real data only; CI guard against mock data; AT-31 to AT-41.
- Superseded D-07 with D-22.

## 1.0 (9 December 2026)
- Project initialised from AGENTS.md and BUILD_PLAN.md.

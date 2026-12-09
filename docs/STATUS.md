# STATUS.md

Milestone: M0 (OPEN — blocked on Memurai Developer install, Mailpit setup, and GitHub remote configuration)
Last updated: 2026-12-09 (14:21 IST)

## Done
- Initialized `.gitignore` (ignores `.env`, `node_modules/`, `dist/`, `.next/`, `.turbo/`, `coverage/`, `.local-storage/`), `.gitattributes`, `.env.example`, and git repository (`main`).
- Created pnpm + Turborepo monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/db`, `packages/domain`, `packages/shared`, `infra/seed`, `scripts/`).
- Configured TypeScript `7.0.2` (`typescript-v7`) for `tsc` typechecks and TypeScript `6.0.3` npm alias (`typescript@npm:typescript@6.0.3`) for ESLint (`typescript-eslint`), NestJS CLI, and Next.js (ADR-002).
- Configured Prisma `7.10.1` stable (avoiding `8.0.0-rc.42`) with `packages/db/prisma/schema.prisma`, initial migration `20261209000000_init_m0`, and non-owner PostgreSQL role `attendpro_app` (`NOBYPASSRLS`) via `scripts/db-migrate.mjs`.
- Implemented `infra/seed/src/dev-seed.ts` (`pnpm db:seed:dev`) writing synthetic `system_metadata.demo_seed_status`.
- Implemented `apps/api` NestJS 12 service with `GET /api/v1/health` (live PostgreSQL, `.local-storage/` via `StoragePort`, Redis/Memurai, and Mailpit SMTP checks + `demoSeedLoaded` from DB).
- Implemented `apps/worker` BullMQ worker with graceful degraded mode when Redis is absent and `GET /health` on port `3002`.
- Implemented `apps/web` Next.js 16 App Router UI with `GUARD-03` `DEMO DATA` banner (`apps/web/src/components/demo-banner.tsx`), live `HealthStatusPanel` with card and keyboard-operable data-table views, and `prefers-reduced-motion` CSS support.
- Implemented `GUARD-01` & `GUARD-02` mock-data guard (`scripts/guard-mock-data.mjs`) and self-test (`scripts/guard-mock-data.test.mjs`).
- Implemented native Windows `pnpm services:check` (`scripts/services-check.mjs`) — no Docker, checks PostgreSQL 16 (`C:\Program Files\PostgreSQL\16`), Memurai Developer, Mailpit (`MAILPIT_PATH` or `PATH`), and `.local-storage/`.
- Added GitHub Actions CI workflow (`.github/workflows/ci.yml`) using native PostgreSQL and Redis on Ubuntu and Windows runners with no Docker and no `services:` blocks (ADR-003).
- Removed hardcoded fallback database password strings from `.env.example` (now `CHANGE_ME_LOCAL_ONLY`), `scripts/db-migrate.mjs`, and `scripts/test-int.mjs`.
- Recorded all default decisions (`D-01`–`D-27`, all `DEFAULT, not yet confirmed` except `D-07` superseded by `D-22`), dependency justifications, and ADRs (`ADR-001`–`ADR-005`) in `docs/DECISIONS.md`.

## Not done / M0 sign-off blockers
1. **Task 1 — Redis / Memurai Developer:** Not installed on this Windows machine (`Get-Service *memurai*` returned no service; `127.0.0.1:6379` `TcpTestSucceeded: False`; `winget` shows `Memurai.MemuraiDeveloper 4.1.2` is available, but installing a Windows service requires Administrator/UAC elevation (`IsAdministrator: False`) and `C:` drive currently has only `~342 MB` free).
2. **Task 2 — Mailpit / SMTP:** `.env` has `MAILPIT_PATH=` (empty), `mailpit.exe` is not on `PATH`, and `127.0.0.1:1025` / `:8025` `TcpTestSucceeded: False` (`axllent.mailpit 1.34.1` is available via `winget` or GitHub releases, not yet installed/configured in `.env`).
3. **Task 3 — Full `status: ok` health check:** Because Memurai and Mailpit are not running locally, `GET /api/v1/health` returns `200` with `status: "degraded"` (`redis: "down"`, `mailpit: "down"`), not `status: "ok"`.
4. **Task 4 — GitHub Actions CI run:** `git remote -v` is empty (no `origin` remote configured) and `gh` CLI is not installed, so `main` cannot be pushed to GitHub or verified in GitHub Actions yet.
5. **M1–M9 milestones:** Not started (M0 remains OPEN pending above blockers and explicit human sign-off).

## Actual verification results (run 9 December 2026)

| Command | Outcome | Observed output summary |
|---|---|---|
| `pnpm install` | **PASSED** (exit 0) | Installed 8 workspace projects cleanly with pnpm `10.15.1` (`typescript@6.0.3` alias + `typescript-v7@7.0.2`, `prisma@7.10.1`). |
| `pnpm services:check` | **FAILED (blocked by missing Memurai & Mailpit)** (exit 1) | `[PASS]` Node.js `v24.11.0`, `[PASS]` pnpm `10.15.1`, `[PASS]` PostgreSQL 16 (`C:\Program Files\PostgreSQL\16\bin\psql.exe`), `[PASS]` `.local-storage/`. `[FAIL]` Redis / Memurai Developer (not installed, `localhost:6379` closed). `[FAIL]` Mailpit (`MAILPIT_PATH` empty and not on `PATH`, SMTP `localhost:1025` closed). |
| `pnpm db:migrate` | **PASSED** (exit 0) | Role `attendpro_app` (`NOBYPASSRLS`) and database `attendpro` verified; Prisma migration `20261209000000_init_m0` applied; non-owner table/sequence privileges granted. |
| `pnpm db:seed:dev` | **PASSED** (exit 0) | `[db:seed:dev] Seeded system_metadata.demo_seed_status at 2026-12-09T06:55:03.197Z (synthetic M0 bootstrap).` |
| `pnpm lint` | **PASSED** (exit 0) | `eslint .` completed with 0 errors and 0 warnings. |
| `pnpm typecheck` | **PASSED** (exit 0) | `turbo run typecheck` passed 10/10 tasks using `node ../../scripts/tsc7.mjs` (`Version 7.0.2`). |
| `pnpm build` | **PASSED** (exit 0) | `turbo run build` passed 6/6 tasks (`@attendpro/shared`, `@attendpro/domain`, `@attendpro/db`, `@attendpro/worker`, `@attendpro/api` `nest build`, `@attendpro/web` `next build`). |
| `pnpm test` | **PASSED** (exit 0) | `[guard:mock] PASSED`; Vitest passed across all 6 tested packages (`domain` 5/5, `shared` 2/2, `db` 1/1, `api` 1/1, `worker` 3/3, `web` 2/2 = 14/14 unit tests); `[guard:mock:test] PASSED`. |
| `pnpm test:int` | **PASSED** (exit 0) | Created ephemeral `attendpro_test`, ran `20261209000000_init_m0`, Supertest `GET /api/v1/health` returned `200` (`database: up`, `storage: up`, 1/1 passed), dropped `attendpro_test`. |
| `pnpm e2e` | **PASSED** (exit 0) | Playwright Chromium verified `/` heading, `DEMO DATA` banner (`GUARD-03`), live `UP` cards for database & storage, keyboard `Enter` toggle for data table, and `@axe-core/playwright` WCAG 2.2 AA scan (0 violations, 1/1 passed). |
| `pnpm dev` + Health check | **DEGRADED (not eligible for M0 sign-off)** | Web `:3000` (`200`), API `:3001/api/v1/health` (`200`, `status: "degraded"`, `demoSeedLoaded: true`, `database: "up"`, `storage: "up"`, `redis: "down"`, `mailpit: "down"`), Worker `:3002/health` (`200`, `status: "degraded"`, `database: "up"`, `redis: "down"`). |
| `git ls-files .env` | **PASSED** (no output) | `.env` is git-ignored and not tracked in git. |
| `git grep -n -E "postgres(ql)?://[^ ]*:[^ ]*@"` | **PASSED (no real credentials)** | Only placeholder `.env.example` (`CHANGE_ME_LOCAL_ONLY`) and ephemeral GitHub Actions CI runner URLs (`attendpro_ci_only`, `postgres`) match; zero real or local `.env` passwords are committed. |

## Acceptance & guard evidence
- **M0 Bootstrap (`BUILD_PLAN.md` §15):** `GET /api/v1/health` returns HTTP `200`, currently `status: "degraded"` due to missing Memurai & Mailpit.
- **GUARD-01 & GUARD-02 (`ADDENDUM_01.md` §5.1, AT-40 partial):**
  - `node scripts/guard-mock-data.mjs`: `[guard:mock] PASSED — Zero GUARD-01 / GUARD-02 violations in production sources.`
  - `node scripts/guard-mock-data.test.mjs`: Plants `const probe = { source: "mockData" };` in `apps/web/src/.guard-probe-temp.ts`, verifies `scripts/guard-mock-data.mjs` exits non-zero reporting `[GUARD-02] apps/web/src/.guard-probe-temp.ts:1 matched "mockData"`, deletes the temporary file in `finally`, and verifies the guard passes again (`[guard:mock:test] PASSED`).
- **GUARD-03 (`ADDENDUM_01.md` §5.1):** Verified in `apps/web/src/components/demo-banner.test.ts` and `apps/web/e2e/smoke.spec.ts`.

## Known issues (S1 to S4)
- **S2 (M0 Sign-off Blocker):** `Memurai Developer` is not installed (`localhost:6379` unreachable). Fix: free disk space on `C:` (currently ~342 MB free), run elevated PowerShell `winget install Memurai.MemuraiDeveloper` (or install from https://www.memurai.com/get-memurai), and start the `Memurai` Windows service.
- **S2 (M0 Sign-off Blocker):** `Mailpit` is not installed/configured (`MAILPIT_PATH=` empty in `.env`, `localhost:1025` unreachable). Fix: install `axllent.mailpit` (or extract `mailpit.exe` from https://github.com/axllent/mailpit/releases), set `MAILPIT_PATH` in `.env`, and run `mailpit.exe`.
- **S2 (M0 Sign-off Blocker):** No GitHub `origin` remote is configured (`git remote -v` empty; `gh` CLI not installed). Fix: create/provide the GitHub repository URL (`git remote add origin <url>`), push `main`, and verify the `AttendPro CI` workflow completes cleanly.
- **S4 (Tooling peer-dependency note):** `eslint-config-next@16.5.1` declares peer `eslint@^9`, while `eslint@10.16.0` is installed at root (root ESLint passes cleanly).

## Open questions / pending confirmations for the human
- Provide the GitHub repository remote URL (or configure `origin`) so `main` can be pushed and GitHub Actions CI verified (Task 4).
- Install Memurai Developer (elevated) and Mailpit (`MAILPIT_PATH` in `.env`) so `pnpm services:check` and `/api/v1/health` return `status: "ok"` (Tasks 1–3).
- Confirm `ADR-003` (GitHub Actions with native runner services — currently `DEFAULT, not yet confirmed`), `D-13` (India-region managed cloud — `DEFAULT, not yet confirmed`), and `D-01`–`D-27` in `docs/DECISIONS.md`.

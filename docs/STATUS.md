# STATUS.md

Milestone: M0 (Bootstrap implemented; awaiting Memurai Developer & Mailpit local install + human sign-off before M1)
Last updated: 2026-12-09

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
- Recorded all default decisions (`D-01`–`D-27`), dependency justifications, and ADRs (`ADR-001`–`ADR-005`) in `docs/DECISIONS.md`.

## Not done
- M1–M9 milestones (awaiting human sign-off on M0 first).
- Local installation of Memurai Developer and standalone Mailpit binary on this Windows workstation (not installed by agent per `BUILD_PLAN.md` §17.6).

## Actual verification results (run 9 December 2026)

| Command | Outcome | Observed output summary |
|---|---|---|
| `pnpm install` | **PASSED** (exit 0) | Installed 8 workspace projects cleanly with pnpm `10.15.1` (`typescript@6.0.3` alias + `typescript-v7@7.0.2`, `prisma@7.10.1`). |
| `pnpm services:check` | **FAILED as expected** (exit 1) | `[PASS]` Node.js `v24.11.0`, `[PASS]` pnpm `10.15.1`, `[PASS]` PostgreSQL 16 (`C:\Program Files\PostgreSQL\16\bin\psql.exe`), `[PASS]` `.local-storage/` (`E:\collegeattendance\antigravity-attendance\.local-storage`). `[FAIL]` Redis / Memurai Developer (not installed, `localhost:6379` closed). `[FAIL]` Mailpit (executable not found via `MAILPIT_PATH` or `PATH`, SMTP `localhost:1025` closed). |
| `pnpm db:migrate` | **PASSED** (exit 0) | Role `attendpro_app` (`NOBYPASSRLS`) and database `attendpro` verified; Prisma migration `20261209000000_init_m0` applied; non-owner table/sequence privileges granted. |
| `pnpm db:seed:dev` | **PASSED** (exit 0) | `[db:seed:dev] Seeded system_metadata.demo_seed_status at 2026-12-09T06:55:03.197Z (synthetic M0 bootstrap).` |
| `pnpm lint` | **PASSED** (exit 0) | `eslint .` completed with 0 errors and 0 warnings. |
| `pnpm typecheck` | **PASSED** (exit 0) | `turbo run typecheck` passed 10/10 tasks using `node ../../scripts/tsc7.mjs` (`Version 7.0.2`). |
| `pnpm build` | **PASSED** (exit 0) | `turbo run build` passed 6/6 tasks (`@attendpro/shared`, `@attendpro/domain`, `@attendpro/db`, `@attendpro/worker`, `@attendpro/api` `nest build`, `@attendpro/web` `next build`). |
| `pnpm test` | **PASSED** (exit 0) | `[guard:mock] PASSED`; Vitest passed across all 6 tested packages (`domain` 5/5, `shared` 2/2, `db` 1/1, `api` 1/1, `worker` 3/3, `web` 2/2 = 14/14 unit tests); `[guard:mock:test] PASSED`. |
| `pnpm test:int` | **PASSED** (exit 0) | Created ephemeral `attendpro_test`, ran `20261209000000_init_m0`, Supertest `GET /api/v1/health` returned `200` with `database: up` & `storage: up` (1/1 passed), dropped `attendpro_test`. |
| `pnpm e2e` | **PASSED** (exit 0) | Playwright Chromium verified `/` heading, `DEMO DATA` banner (`GUARD-03`), live `UP` cards for database & storage, keyboard `Enter` toggle for data table, and `@axe-core/playwright` WCAG 2.2 AA scan (0 violations, 1/1 passed). |
| `pnpm dev` + Health check | **PASSED (degraded due to missing Redis/Mailpit)** | Web (`http://localhost:3000`) returned `200`; API (`http://localhost:3001/api/v1/health`) returned `200` with `status: "degraded"`, `demoSeedLoaded: true`, `database: "up"`, `storage: "up"`, `redis: "down"`, `mailpit: "down"`; Worker (`http://localhost:3002/health`) returned `200` with `status: "degraded"`, `database: "up"`, `redis: "down"`. |

## Acceptance & guard evidence
- **M0 Bootstrap (`BUILD_PLAN.md` §15):** `GET /api/v1/health` returns HTTP `200` with live dependency statuses; `pnpm dev` starts web (`:3000`), api (`:3001`), and worker (`:3002`); `docs/STATUS.md`, `docs/DECISIONS.md`, and `docs/CHANGELOG.md` are populated.
- **GUARD-01 & GUARD-02 (`ADDENDUM_01.md` §5.1, AT-40 partial):**
  - `node scripts/guard-mock-data.mjs`: `[guard:mock] PASSED — Zero GUARD-01 / GUARD-02 violations in production sources.`
  - `node scripts/guard-mock-data.test.mjs`: Plants `const probe = { source: "mockData" };` in `apps/web/src/.guard-probe-temp.ts`, verifies `scripts/guard-mock-data.mjs` exits non-zero reporting `[GUARD-02] apps/web/src/.guard-probe-temp.ts:1 matched "mockData"`, deletes the temporary file in `finally`, and verifies the guard passes again (`[guard:mock:test] PASSED`).
- **GUARD-03 (`ADDENDUM_01.md` §5.1):** Verified in `apps/web/src/components/demo-banner.test.ts` (never renders in `production`) and `apps/web/e2e/smoke.spec.ts` (renders `DEMO DATA` banner in `development`).

## Known issues (S1 to S4)
- **S3 (Local environment dependency missing):** `Memurai Developer` (Redis 7-compatible service on `localhost:6379`) is not installed on this Windows machine. Fix: install Memurai Developer (`winget install Memurai.MemuraiDeveloper` or https://www.memurai.com/get-memurai) and start the `Memurai` service.
- **S3 (Local environment dependency missing):** `Mailpit` standalone Windows binary (`mailpit.exe`) is not present on `PATH` or `MAILPIT_PATH` (SMTP `localhost:1025` closed). Fix: download `mailpit.exe` from https://github.com/axllent/mailpit/releases, place it on `PATH` or set `MAILPIT_PATH` in `.env`, and run `mailpit.exe`.
- **S4 (Tooling peer-dependency note):** `eslint-config-next@16.5.1` declares peer `eslint@^9`, while `eslint@10.16.0` is installed at root (root ESLint uses `eslint@10.16.0` + `typescript-eslint@8.75.0` directly and passes cleanly).

## Open questions / pending confirmations for the human
- Confirm `ADR-003` (GitHub Actions with native runner services — currently marked `DEFAULT, not yet confirmed`).
- Confirm `D-13` hosting account and India-region managed cloud provider (`DEFAULT, not yet confirmed`, needed from Head of IT).
- Confirm institutional policy defaults `D-01`–`D-27` in `docs/DECISIONS.md` (currently `DEFAULT, not yet confirmed`).
- Install Memurai Developer and Mailpit locally if you want `pnpm services:check` and `/api/v1/health` to transition from `degraded` to `ok` before starting M1.

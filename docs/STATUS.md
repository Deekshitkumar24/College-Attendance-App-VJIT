# STATUS.md

Milestone: M0 (Ready for human sign-off — all M0 verification gates passed; do not start M1 until signed off)
Last updated: 2026-12-09 (16:33 IST)

## Done
- Initialized `.gitignore` (ignores `.env`, `node_modules/`, `dist/`, `.next/`, `.turbo/`, `coverage/`, `.local-storage/`), `.gitattributes`, `.env.example`, and git repository (`main`).
- Created pnpm + Turborepo monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/db`, `packages/domain`, `packages/shared`, `infra/seed`, `scripts/`).
- Configured TypeScript `7.0.2` (`typescript-v7`) for `tsc` typechecks and TypeScript `6.0.3` npm alias (`typescript@npm:typescript@6.0.3`) for ESLint (`typescript-eslint`), NestJS CLI, and Next.js (ADR-002).
- Configured Prisma `7.10.1` stable (avoiding `8.0.0-rc.42`) with `packages/db/prisma/schema.prisma`, initial migration `20261209000000_init_m0`, and non-owner PostgreSQL role `attendpro_app` (`NOBYPASSRLS`) via `scripts/db-migrate.mjs`.
- Implemented `infra/seed/src/dev-seed.ts` (`pnpm db:seed:dev`) writing synthetic `system_metadata.demo_seed_status`.
- Implemented `apps/api` NestJS 12 service with `GET /api/v1/health` (live PostgreSQL, `.local-storage/` via `StoragePort`, Redis/Memurai, and Mailpit SMTP checks + `demoSeedLoaded` from DB).
- Implemented `apps/worker` BullMQ worker reusing `@attendpro/db`, `@attendpro/domain`, and `@attendpro/shared`, with `GET /health` on port `3002`.
- Implemented `apps/web` Next.js 16 App Router UI with `GUARD-03` `DEMO DATA` banner (`apps/web/src/components/demo-banner.tsx`), live `HealthStatusPanel` with card and keyboard-operable data-table views, and `prefers-reduced-motion` CSS support.
- Implemented `GUARD-01` & `GUARD-02` mock-data guard (`scripts/guard-mock-data.mjs`) and self-test (`scripts/guard-mock-data.test.mjs`).
- Verified all native Windows services (no Docker):
  - **PostgreSQL 16:** `C:\Program Files\PostgreSQL\16` (`postgresql-x64-16` `Running`, `Automatic`)
  - **Memurai Developer:** `C:\Program Files\Memurai\memurai.exe` (`Memurai` Windows service `Running`, `Automatic`, `127.0.0.1:6379` reachable)
  - **Mailpit:** `E:\collegeattendance\tools\mailpit\mailpit.exe` (`v1.34.1`, `MAILPIT_PATH` set in `.env`, SMTP `127.0.0.1:1025` and UI `127.0.0.1:8025` verified)
  - **Local storage:** `.local-storage/` behind `StoragePort` (`LocalStorageAdapter`)
- Added GitHub Actions CI workflow (`.github/workflows/ci.yml`) using native PostgreSQL and Redis on Ubuntu (`ubuntu-latest` / Ubuntu 26.04 `resolute`) and Windows PowerShell checks, with zero Docker and zero `services:` blocks (`ADR-003`).
- Configured `origin` (`https://github.com/Deekshitkumar24/College-Attendance-App-VJIT.git`), pushed `main`, and verified green GitHub Actions CI runs (`48285004072` and `48285746917`).
- Recorded all default decisions (`D-01`–`D-27`, all `DEFAULT, not yet confirmed` except `D-07` superseded by `D-22`), dependency justifications, and ADRs (`ADR-001`–`ADR-005`) in `docs/DECISIONS.md`.

## Not done
- M1–M9 milestones (not started; awaiting explicit owner sign-off on M0).

## Actual verification results (run 9 December 2026)

| Check / Command | Exit Code | Outcome | Observed output summary |
|---|---|---|---|
| `pnpm services:check` | `0` | **PASSED** | `[PASS]` Node `v24.11.0`, `[PASS]` pnpm `10.15.1`, `[PASS]` PostgreSQL 16 (`C:\Program Files\PostgreSQL\16\bin\psql.exe`), `[PASS]` Redis / Memurai Developer (`localhost:6379`, Memurai service detected), `[PASS]` Mailpit (`E:\collegeattendance\tools\mailpit\mailpit.exe`, SMTP `localhost:1025`), `[PASS]` `.local-storage/`. |
| `pnpm dev` + Health check | `0` | **PASSED (`status: "ok"`)** | Web `:3000` (`200`); API `:3001/api/v1/health` (`200`, `status: "ok"`, `demoSeedLoaded: true`, `database: "up"` 284 ms, `redis: "up"` 204 ms, `mailpit: "up"` 183 ms, `storage: "up"` 210 ms); Worker `:3002/health` (`200`, `status: "ok"`, `database: "up"` 190 ms, `redis: "up"` 138 ms). Dev processes and Mailpit daemon stopped cleanly after verification. |
| `pnpm test:int` | `0` | **PASSED** | Created ephemeral `attendpro_test`, ran `20261209000000_init_m0`, Supertest `GET /api/v1/health` passed (`1/1`), dropped `attendpro_test`. |
| `pnpm e2e` | `0` | **PASSED** | Playwright Chromium verified `/` heading, `DEMO DATA` banner (`GUARD-03`), live `UP` cards, keyboard `Enter` data-table toggle, and `@axe-core/playwright` WCAG 2.2 AA scan (`0` violations, `1/1` passed). |
| `pnpm lint` | `0` | **PASSED** | `eslint .` passed with 0 errors and 0 warnings. |
| `pnpm typecheck` | `0` | **PASSED** | `turbo run typecheck` passed 10/10 tasks via `scripts/tsc7.mjs` (`Version 7.0.2`). |
| `pnpm test` | `0` | **PASSED** | `[guard:mock] PASSED`; Vitest passed across 6 packages (`14/14` unit tests); `[guard:mock:test] PASSED`. |
| `pnpm build` | `0` | **PASSED** | `turbo run build` passed 6/6 tasks (`shared`, `domain`, `db`, `worker`, `api` `nest build`, `web` `next build`). |
| `git ls-files .env` | `0` | **PASSED (no output)** | `.env` is git-ignored and not tracked. |
| `git grep -n -E "postgres(ql)?://[^ ]*:[^ ]*@"` | `0` | **PASSED (no real credentials)** | Only `.env.example` placeholders (`CHANGE_ME_LOCAL_ONLY`) and ephemeral GitHub Actions CI runner URLs (`attendpro_ci_only`, `postgres`) matched. |
| **GitHub Actions CI (`AttendPro CI`)** | — | **PASSED (`completed` / `success`)** | **Run URL:** https://github.com/Deekshitkumar24/College-Attendance-App-VJIT/actions/runs/48285004072 (SHA `b12aef75df6a98d4fa9831b61b561f18aadbacda`) and https://github.com/Deekshitkumar24/College-Attendance-App-VJIT/actions/runs/48285746917 (SHA `b55dc2f5a535330c60d2c2cbe49b8d349a412c50`), branch `main`. Both Ubuntu Native Services and Windows PowerShell jobs passed. |

## Acceptance & guard evidence
- **M0 Bootstrap (`BUILD_PLAN.md` §15):** `pnpm services:check` exits `0`; `GET /api/v1/health` returns HTTP `200` with `status: "ok"` (`database`, `redis`, `mailpit`, `storage` all `"up"`); `pnpm dev` starts web (`:3000`), api (`:3001`), and worker (`:3002`); GitHub Actions CI is green.
- **GUARD-01 & GUARD-02 (`ADDENDUM_01.md` §5.1, AT-40 partial):**
  - `node scripts/guard-mock-data.mjs`: `[guard:mock] PASSED — Zero GUARD-01 / GUARD-02 violations in production sources.`
  - `node scripts/guard-mock-data.test.mjs`: Plants `const probe = { source: "mockData" };` in `apps/web/src/.guard-probe-temp.ts`, verifies `scripts/guard-mock-data.mjs` exits non-zero reporting `[GUARD-02] apps/web/src/.guard-probe-temp.ts:1 matched "mockData"`, removes the file in `finally`, and verifies the guard passes again (`[guard:mock:test] PASSED`).
- **GUARD-03 (`ADDENDUM_01.md` §5.1):** Verified in `apps/web/src/components/demo-banner.test.ts` and `apps/web/e2e/smoke.spec.ts`.

## Known issues (S1 to S4)
- **S4 (Tooling peer-dependency note):** `eslint-config-next@16.5.1` declares peer `eslint@^9`, while `eslint@10.16.0` is installed at root (root ESLint passes cleanly).

## Open questions / owner confirmations pending (non-blocking for M0 completion)
- Confirm `ADR-003` (GitHub Actions CI), `D-13` (Hosting), and institutional policy defaults `D-01`–`D-27` in `docs/DECISIONS.md` (all remain `DEFAULT, not yet confirmed`).
- Explicit owner sign-off to proceed from M0 to M1.

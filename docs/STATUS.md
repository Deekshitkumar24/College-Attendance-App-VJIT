# STATUS.md

Milestone: M0 (OPEN — Mailpit verified; blocked on Memurai Developer installation and GitHub remote configuration)
Last updated: 2026-12-09 (15:53 IST)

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
- Installed Mailpit `v1.34.1` (`windows/amd64`) at `E:\collegeattendance\tools\mailpit\mailpit.exe`, updated `MAILPIT_PATH` in local `.env`, and verified SMTP (`127.0.0.1:1025`) and Web UI (`http://127.0.0.1:8025` HTTP `200`).
- Added GitHub Actions CI workflow (`.github/workflows/ci.yml`) using native PostgreSQL and Redis on Ubuntu and Windows runners with no Docker and no `services:` blocks (ADR-003).
- Recorded all default decisions (`D-01`–`D-27`, all `DEFAULT, not yet confirmed` except `D-07` superseded by `D-22`), dependency justifications, and ADRs (`ADR-001`–`ADR-005`) in `docs/DECISIONS.md`.

## Not done / M0 sign-off blockers
1. **Redis / Memurai Developer (Task 1):** Still not installed on this machine (`Get-Service *memurai*` returned only `postgresql-x64-16`; `C:\Program Files\Memurai\memurai.exe` does not exist; `127.0.0.1:6379` `TcpTestSucceeded: False`). Disk space on `C:` has since been freed (`2,354,204,672` bytes / `~2.19 GB` free; `E:` has `~133.9 GB` free), so the remaining blocker is running the official MSI installer (`winget install Memurai.MemuraiDeveloper`, v4.1.2) from an Administrator/UAC-elevated Windows terminal (`IsAdministrator: False` in this session) and starting the `Memurai` Windows service.
2. **Complete `status: ok` health check (Task 2):** With PostgreSQL, `.local-storage/`, and Mailpit (`E:\collegeattendance\tools\mailpit\mailpit.exe`) all `up`, `GET /api/v1/health` still returns `status: "degraded"` solely because `redis` is `"down"`.
3. **GitHub Actions CI run (Task 3):** `git remote -v` is still empty (no `origin` remote configured). Awaiting the GitHub repository URL from the owner.
4. **M1–M9 milestones:** Not started (M0 remains OPEN pending blockers above and explicit owner sign-off).

## Actual verification results (run 9 December 2026)

| Command | Exit Code | Outcome | Observed output summary |
|---|---|---|---|
| `pnpm services:check` | `1` | **FAILED (Redis/Memurai missing)** | `[PASS]` Node `v24.11.0`, `[PASS]` pnpm `10.15.1`, `[PASS]` PostgreSQL 16 (`C:\Program Files\PostgreSQL\16\bin\psql.exe`), `[PASS]` Mailpit (`E:\collegeattendance\tools\mailpit\mailpit.exe`, SMTP `localhost:1025`, UI `200`), `[PASS]` `.local-storage/`. `[FAIL]` Redis / Memurai Developer (`localhost:6379` closed, not installed). |
| `pnpm dev` + Health check | `0` | **DEGRADED (not eligible for M0 sign-off)** | Web `:3000` (`200`); API `:3001/api/v1/health` (`200`, `status: "degraded"`, `demoSeedLoaded: true`, `database: "up"` 219 ms, `mailpit: "up"` 156 ms, `storage: "up"` 168 ms, `redis: "down"`); Worker `:3002/health` (`200`, `status: "degraded"`, `database: "up"` 221 ms, `redis: "down"`). All dev processes and Mailpit daemon stopped cleanly after check. |
| `pnpm test:int` | `0` | **PASSED** | Created ephemeral `attendpro_test`, ran `20261209000000_init_m0`, Supertest `GET /api/v1/health` passed (`1/1`), dropped `attendpro_test`. |
| `pnpm e2e` | `0` | **PASSED** | Playwright Chromium verified `/` heading, `DEMO DATA` banner (`GUARD-03`), live `UP` cards, keyboard `Enter` data-table toggle, and `@axe-core/playwright` WCAG 2.2 AA scan (`0` violations, `1/1` passed). |
| `pnpm lint` | `0` | **PASSED** | `eslint .` passed with 0 errors and 0 warnings. |
| `pnpm typecheck` | `0` | **PASSED** | `turbo run typecheck` passed 10/10 tasks via `scripts/tsc7.mjs` (`Version 7.0.2`). |
| `pnpm test` | `0` | **PASSED** | `[guard:mock] PASSED`; Vitest passed across 6 packages (`domain` 5/5, `shared` 2/2, `db` 1/1, `api` 1/1, `worker` 3/3, `web` 2/2 = 14/14 unit tests); `[guard:mock:test] PASSED`. |
| `pnpm build` | `0` | **PASSED** | `turbo run build` passed 6/6 tasks (`shared`, `domain`, `db`, `worker`, `api` `nest build`, `web` `next build`). |
| `git ls-files .env` | `0` | **PASSED (no output)** | `.env` is git-ignored and not tracked. |
| `git grep -n -E "postgres(ql)?://[^ ]*:[^ ]*@"` | `0` | **PASSED (no real credentials)** | Only `.env.example` placeholders (`CHANGE_ME_LOCAL_ONLY`) and ephemeral GitHub Actions CI runner URLs (`attendpro_ci_only`, `postgres`) matched. |

## Acceptance & guard evidence
- **GUARD-01 & GUARD-02 (`ADDENDUM_01.md` §5.1, AT-40 partial):**
  - `node scripts/guard-mock-data.mjs`: `[guard:mock] PASSED — Zero GUARD-01 / GUARD-02 violations in production sources.`
  - `node scripts/guard-mock-data.test.mjs`: Plants `const probe = { source: "mockData" };` in `apps/web/src/.guard-probe-temp.ts`, verifies `scripts/guard-mock-data.mjs` exits non-zero reporting `[GUARD-02] apps/web/src/.guard-probe-temp.ts:1 matched "mockData"`, removes the file in `finally`, and verifies the guard passes again (`[guard:mock:test] PASSED`).
- **GUARD-03 (`ADDENDUM_01.md` §5.1):** Verified in `apps/web/src/components/demo-banner.test.ts` and `apps/web/e2e/smoke.spec.ts`.

## Open questions / required owner actions to close M0
1. Run an Administrator PowerShell and install Memurai Developer (`winget install Memurai.MemuraiDeveloper`) so the `Memurai` Windows service runs on `localhost:6379` (`C:` now has `~2.19 GB` free).
2. Provide the GitHub repository URL (`git remote add origin <url>`) so `main` can be pushed and `.github/workflows/ci.yml` verified.
3. Confirm `ADR-003` (GitHub Actions CI), `D-13` (Hosting), and `D-01`–`D-27` in `docs/DECISIONS.md` (all remain `DEFAULT, not yet confirmed`).

# STATUS.md

Milestone: **M0 Closed (`G0` Approved — 5.0% MVP Complete)**; Stage 2 (`PLAN-M1`) submitted for owner approval (do NOT write M1 code until `PLAN-M1` is ticked)
Last updated: 2026-12-09 (17:50 IST)

## Done
- Initialized `.gitignore` (ignores `.env`, `node_modules/`, `dist/`, `.next/`, `.turbo/`, `coverage/`, `.local-storage/`), `.gitattributes`, `.env.example`, and git repository (`main`).
- Created pnpm + Turborepo monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/db`, `packages/domain`, `packages/shared`, `infra/seed`, `scripts/`).
- Configured TypeScript `7.0.2` (`typescript-v7`) for `tsc` typechecks and TypeScript `6.0.3` npm alias (`typescript@npm:typescript@6.0.3`) for ESLint (`typescript-eslint`), NestJS CLI, and Next.js (`ADR-002`).
- Configured Prisma `7.10.1` stable (avoiding `8.0.0-rc.42`) with `packages/db/prisma/schema.prisma`, initial migration `20261209000000_init_m0`, and non-owner PostgreSQL role `attendpro_app` (`NOBYPASSRLS`) via `scripts/db-migrate.mjs` (`ADR-004`).
- Implemented `infra/seed/src/dev-seed.ts` (`pnpm db:seed:dev`) writing synthetic `system_metadata.demo_seed_status`.
- Implemented `apps/api` NestJS 12 service with `GET /api/v1/health` (live PostgreSQL, `.local-storage/` via `StoragePort`, Redis/Memurai, and Mailpit SMTP checks + `demoSeedLoaded` from DB).
- Implemented `apps/worker` BullMQ worker reusing `@attendpro/db`, `@attendpro/domain`, and `@attendpro/shared`, with `GET /health` on port `3002`.
- Implemented `apps/web` Next.js 16 App Router UI with `GUARD-03` `DEMO DATA` banner (`apps/web/src/components/demo-banner.tsx`), live `HealthStatusPanel` with card and keyboard-operable data-table views, and `prefers-reduced-motion` CSS support.
- Implemented `GUARD-01` & `GUARD-02` mock-data guard (`scripts/guard-mock-data.mjs`) and self-test (`scripts/guard-mock-data.test.mjs`).
- Verified all native Windows services (no Docker, `ADR-001` `CONFIRMED`):
  - **PostgreSQL 16:** `C:\Program Files\PostgreSQL\16` (`postgresql-x64-16` `Running`, `Automatic`)
  - **Memurai Developer:** `C:\Program Files\Memurai\memurai.exe` (`Memurai` Windows service `Running`, `Automatic`, `127.0.0.1:6379` reachable)
  - **Mailpit:** `E:\collegeattendance\tools\mailpit\mailpit.exe` (`v1.34.1`, `MAILPIT_PATH` set in `.env`, SMTP `127.0.0.1:1025` and UI `127.0.0.1:8025` verified during active run)
  - **Local storage:** `.local-storage/` behind `StoragePort` (`LocalStorageAdapter`)
- Moved pnpm/npm/Playwright caches off `C:` to `E:\collegeattendance\` (`C:` freed from ~2.05 GB to ~5.02 GB) and reinstalled Playwright Chromium (`v1255`) + Headless Shell + FFMPEG to `E:\collegeattendance\.playwright`; updated `apps/web/playwright.config.ts` so `PLAYWRIGHT_BROWSERS_PATH` takes precedence over system Chrome on Windows.
- Added GitHub Actions CI workflow (`.github/workflows/ci.yml`) using native PostgreSQL and Redis on Ubuntu (`ubuntu-latest` / Ubuntu 26.04 `resolute`) and Windows PowerShell checks (`ADR-003` `CONFIRMED`).
- Created Stage 0/1 governance & specification docs: `docs/ADDENDUM_02.md`, `docs/MVP_FEATURE_CHART.md` (sections `3.1`–`3.16`, ungrouped feature rows, 14 `OUT` rows), and `docs/OPEN_QUESTIONS.md` (`Q-01`–`Q-10`).
- Recorded decision statuses in `docs/DECISIONS.md`: `ADR-001` & `ADR-003` `CONFIRMED`; `ADR-002`, `ADR-004`, `ADR-005`, `D-01`–`D-06`, `D-08`–`D-31`, and `G-01`–`G-10` marked `DEFAULT, not yet confirmed`; `D-07` `SUPERSEDED by D-22`.

## Not done
- M1–M9 milestones and Pilot Launch Readiness (`0%` of remaining `95%`; waiting on Gate `PLAN-M1` approval before any M1 code).

## Actual verification results (9 December 2026)

| Check / Command | Exit Code | Outcome | Observed output summary |
|---|---|---|---|
| `pnpm services:check` (with all native services active) | `0` | **PASSED** | `[PASS]` Node `v24.11.0`, `[PASS]` pnpm `10.15.1`, `[PASS]` PostgreSQL 16, `[PASS]` Redis / Memurai Developer (`localhost:6379`), `[PASS]` Mailpit (`E:\collegeattendance\tools\mailpit\mailpit.exe`, SMTP `localhost:1025`), `[PASS]` `.local-storage/`. *(Note: when Mailpit is stopped intentionally after dev teardown, `services:check` accurately reports Mailpit `ECONNREFUSED`.)* |
| `pnpm dev` + Health check | `0` | **PASSED (`status: "ok"`)** | Web `:3000` (`200`); API `:3001/api/v1/health` (`200`, `status: "ok"`, `demoSeedLoaded: true`, `database: "up"`, `redis: "up"`, `mailpit: "up"`, `storage: "up"`); Worker `:3002/health` (`200`, `status: "ok"`, `database: "up"`, `redis: "up"`). Processes stopped cleanly after verification. |
| `pnpm test:int` | `0` | **PASSED** | Ephemeral `attendpro_test`, migration `20261209000000_init_m0`, Supertest `GET /api/v1/health` passed (`1/1`), database dropped cleanly. |
| `pnpm e2e` (against `E:\collegeattendance\.playwright`) | `0` | **PASSED** | Re-run after Playwright Chromium `159.0.8154.6` (`chromium-1255` / `chromium_headless_shell-1255`) install to `E:\collegeattendance\.playwright`: `Running 1 test using 1 worker ... ok 1 [chromium] > e2e\smoke.spec.ts:5:3 ... 1 passed (11.5s)`. Axe WCAG 2.2 AA `0` violations. |
| `pnpm lint` | `0` | **PASSED** | `eslint .` passed with 0 errors and 0 warnings. |
| `pnpm typecheck` | `0` | **PASSED** | `turbo run typecheck` passed 10/10 tasks via `scripts/tsc7.mjs` (`Version 7.0.2`). |
| `pnpm test` | `0` | **PASSED** | `[guard:mock] PASSED`; Vitest passed across 6 packages (`14/14` unit tests); `[guard:mock:test] PASSED`. |
| `pnpm build` | `0` | **PASSED** | `turbo run build` passed 6/6 tasks (`shared`, `domain`, `db`, `worker`, `api` `nest build`, `web` `next build`). |
| `git ls-files .env` | `0` | **PASSED (no output)** | `.env` is git-ignored and not tracked. |
| `git grep -n -E "postgres(ql)?://[^ ]*:[^ ]*@"` | `0` | **PASSED (no real credentials)** | Only `.env.example` placeholders (`CHANGE_ME_LOCAL_ONLY`) and ephemeral GitHub Actions CI runner URLs (`attendpro_ci_only`, `postgres`) matched. |
| **GitHub Actions CI (`AttendPro CI`, pre-closure HEAD `16faffb`)** | — | **PASSED (`completed` / `success`)** | Run ID **`48287542395`** (https://github.com/Deekshitkumar24/College-Attendance-App-VJIT/actions/runs/48287542395), branch `main`, SHA `16faffb60a5052b3cc4dc6a32bb3fabb39f53e1e`. |

## Acceptance & guard evidence
- **M0 Bootstrap (`BUILD_PLAN.md` §15):** `pnpm services:check` (active stack) exits `0`; `GET /api/v1/health` returns HTTP `200` with `status: "ok"`; `pnpm dev` starts web (`:3000`), api (`:3001`), and worker (`:3002`); GitHub Actions CI passes on `main`.
- **GUARD-01 & GUARD-02 (`ADDENDUM_01.md` §5.1, AT-40 partial):**
  - `node scripts/guard-mock-data.mjs`: `[guard:mock] PASSED — Zero GUARD-01 / GUARD-02 violations in production sources.`
  - `node scripts/guard-mock-data.test.mjs`: Plants `const probe = { source: "mockData" };` in `apps/web/src/.guard-probe-temp.ts`, verifies non-zero exit matching `mockData`, cleans up file, re-verifies pass (`[guard:mock:test] PASSED`).
- **GUARD-03 (`ADDENDUM_01.md` §5.1):** Verified in `apps/web/src/components/demo-banner.test.ts` and `apps/web/e2e/smoke.spec.ts`.

## Known issues (S1 to S4)
- **KI-001 (S4 Low):** `eslint-config-next@16.5.1` declares peer `eslint@^9`, while root uses `eslint@10.16.0` (peer warning during `pnpm install`). Safe for now because root `eslint.config.mjs` uses ESLint 10 flat config (`@eslint/js` + `typescript-eslint`) directly; `pnpm lint` exits `0` with zero errors/warnings.

## Open questions & pending approvals (`docs/OPEN_QUESTIONS.md`)
- **`PLAN-M1`:** Revised plan submitted (guardian scope restricted to `AT-27` DB/RLS tables `guardian_student_links` and `guardian_consents` with guardian portal `OUT`; student OTP Mailpit-only in development; `D-14` sole M1 institutional decision); **awaiting explicit owner approval**.
- **`D-14`** (`Local accounts with invitations and one-time codes; SSO later`): **`DEFAULT, not yet confirmed`** — awaiting explicit owner confirmation.
- **Rate limits (`docs/DECISIONS.md`):** `10 requests per 15 minutes per account` and `100 requests per 15 minutes per IP` — **`PROPOSED, NOT YET CONFIRMED`**.
- **Original ZIP comparison:** Pending — no owner ZIP file is present in `E:\collegeattendance\` to compare against `docs/MVP_FEATURE_CHART.md`.
- **Open questions (`Q-01`–`Q-10`):** All 10 questions remain `OPEN` (no owner answers inferred from proposed defaults). Later milestone blockers: **`Q-05`** required before `PLAN-M5`; **`Q-07`** required before M3 live upload malware scanning; **`Q-08`** required before M9 year-end promotion (`Q-09` / `Q-10` needed for M2 / M8 production delivery).
- **M0 closure CI (`main`):** Run ID `48307518541` (`b55955ca2e8fa7986f1a222056d6f61428b4e09f`) -> `completed` / `success`.

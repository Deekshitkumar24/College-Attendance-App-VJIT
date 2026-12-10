# STATUS.md

Milestone: **M0 Closed (`G0` Approved — 5.0% MVP)** · **M1 Built on `m1-accounts` (Awaiting Gate `SIGNOFF-M1` — 10.0% pending sign-off)**
Last updated: 2026-12-10 (18:50 IST)

## Done (M0 + M1 on branch `m1-accounts`)
- **M0 (Closed, 5.0%):** Monorepo, native PostgreSQL 16 + Memurai Developer + Mailpit + `.local-storage/`, `GET /api/v1/health`, `GUARD-01`/`GUARD-02`/`GUARD-03`, and green GitHub Actions CI on `main`.
- **M1 Schema, Migration & Privilege Hardening (`docs/M1_SCHEMA_DESIGN.md`, `packages/db/`):**
  - Added 11 M1 tables (`users`, `role_assignments`, `auth_sessions`, `activation_tokens`, `password_reset_tokens`, `otp_challenges`, `mfa_recovery_codes`, `guardian_student_links`, `guardian_consents`, `audit_events`, `admin_bootstrap_challenges`) with `ENABLE` + `FORCE ROW LEVEL SECURITY`.
  - Created `NOLOGIN` function-owner role `attendpro_rls_definer` (`BYPASSRLS`, `PROPOSED, NOT YET CONFIRMED`), kept `attendpro_app` strictly `NOBYPASSRLS`, revoked `CREATE` on `public` and `TEMP` on DB, revoked `UPDATE`/`DELETE`/`TRUNCATE` on `audit_events` + immutable trigger, and locked down `admin_bootstrap_challenges`.
  - Configured PostgreSQL `options: '-c timezone=UTC'` in `createDbClient()` (`packages/db/src/client.ts`) preventing local OS timezone shifts on session expiry timestamps.
- **Bootstrap & Security CLIs (`scripts/`):**
  - `npm run admin:bootstrap:prepare` (creates 256-bit CSPRNG one-time bootstrap challenge via `DATABASE_ADMIN_URL`).
  - `npm run admin:bootstrap` (connects as `attendpro_app`; calls non-rolling-back `auth_create_initial_main_admin` so failed attempts + `admin.bootstrap_rejected` audits persist and lock at 5 failures; refuses `--token` / `--password` CLI arguments; collects secrets via hidden TTY terminal input or non-interactive `--token-stdin` without echoing or logging; sets TOTP MFA + 10 recovery codes once and refuses re-execution).
  - Reconciled `15` `SECURITY DEFINER` function inventory across `packages/db/prisma/migrations/20261210000000_m1_identity_rbac_audit/migration.sql` (§5.1–§5.15 + 15 `GRANT EXECUTE` statements) and `docs/M1_SCHEMA_DESIGN.md` §3.
  - `npm run mfa:rotate-keys` (re-encrypts versioned AES-256-GCM `<ver>:<iv>:<tag>:<ct>` TOTP secrets across key rotations).
- **Domain & Shared (`packages/domain/`, `packages/shared/`):**
  - Declarative `SRS §5.5` central permission matrix (`ALL_CAPABILITIES` x `ALL_ROLES`), `AUTH_POLICY`, breached/length password validator, lockout evaluator, temporary role `<=180d` check, Zod auth DTOs, and PII masking (`maskEmail`, `maskPhone`, `redactLogFields`).
- **API Auth, RBAC, Rate Limits, Mailpit & Audit (`apps/api/src/`):**
  - Global `AuthGuard` + `PermissionGuard`, `HttpOnly` `SameSite=Lax` cookies (`attendpro_sid` + `attendpro_csrf`), double-submit CSRF & strict Origin middleware, Argon2id hashing, TOTP MFA (`otpauth` + `qrcode`) + 10 single-use recovery codes, 72h activation + resend prior-token invalidation (`AT-24`), 30m forgot/reset revoking all sessions (`G-01`), change password, Memurai Redis rate limits (`10/15m` account, `100/15m` IP — `PROPOSED, NOT YET CONFIRMED`) + 5-fail/15m lockout email (`AT-25`), student 6-digit email OTP (`G-06`, Mailpit-only in dev; SMS untested), multi-role header switcher with session rotation (`G-04`), instant suspension/deactivation revocation, cross-department `AT-09` isolation, and read-only `/audit-events` + formula-neutralized CSV export.
- **Unified Portal & UI (`apps/web/src/`):**
  - Single `/login` page (password + student 6-digit OTP tabs + inline MFA challenge/enrolment + recovery codes), `/activate/[token]`, `/forgot-password`, `/reset-password/[token]`, `/account/security`, `/admin`, `/hod`, `/audit`, and authenticated role placeholder pages (`/principal`, `/incharge`, `/faculty`, `/student`, `/exam`) with strict `"You do not have access to this page"` boundaries.

## Not done
- M1 Gate `SIGNOFF-M1` (open; PR awaiting CI verification + owner review before merging to `main`).
- M2–M9 milestones and Launch Readiness (`85%` post-M1; M2 cannot begin until `SIGNOFF-M1`).

## Actual verification results (10 December 2026 — branch `m1-accounts`, post-PR #1 security review fixes)

| Check / Command | Exit Code | Outcome | Observed output summary |
|---|---|---|---|
| `C:\` and `E:\` disk free space | `0` | **VERIFIED** | `C:\` = `3.4 GB`, `E:\` = `131.59 GB` (caches on `E:\collegeattendance\`). |
| `pnpm services:check` (with Mailpit started) | `0` | **PASSED** | Node `v24.11.0`, pnpm `10.15.1`, PostgreSQL 16, Memurai Developer (`localhost:6379`), Mailpit (`E:\collegeattendance\tools\mailpit\mailpit.exe`, SMTP `localhost:1025`), `.local-storage/` all `[PASS]`. |
| Live Mailpit SMTP probe (`nodemailer` -> `:1025` / `:8025`) | `0` | **PASSED** | `MAILPIT_COUNT=1 LATEST=M1 SMTP Mailpit Probe` confirmed against Mailpit HTTP API, then cleared. |
| `pnpm lint` | `0` | **PASSED** | `eslint .` passed with `0` errors and `0` warnings. |
| `pnpm typecheck` | `0` | **PASSED** | `turbo run typecheck` passed `10/10` tasks via TypeScript `7.0.2` (`scripts/tsc7.mjs`). |
| `pnpm test` (`GUARD-01` + Vitest + `GUARD-02` + `bootstrap-input.test.mjs`) | `0` | **PASSED** | `[guard:mock] PASSED`; `28/28` Vitest unit tests (`9` turbo tasks, `6` packages, `0` skipped); `[guard:mock:test] PASSED`; `bootstrap-input.test.mjs` `8/8` tests passed (hidden TTY prompts, Ctrl+C cancellation + raw mode restore, `--token-stdin`, zero CLI/positional secret exposure). |
| `pnpm build` | `0` | **PASSED** | `turbo run build` passed `6/6` tasks (`api` `nest build`, `web` `next build`, `worker`, `db`, `domain`, `shared`). |
| `pnpm test:int` | `0` | **PASSED** | Ephemeral `attendpro_test` created, migrated (`2` migrations), tested across `3` suites / `9/9` tests (`01-db-security.int.spec.ts` `4/4` verifying CLI secret-arg rejection & `--token-stdin` no-echo, `02-auth-rbac.int.spec.ts` `4/4`, `health.int.spec.ts` `1/1`), and dropped cleanly. |
| `pnpm e2e` (`PLAYWRIGHT_BROWSERS_PATH=E:\collegeattendance\.playwright`) | `0` | **PASSED** | `4/4` Playwright + `@axe-core/playwright` (`wcag22aa`) tests passed (`m1-auth-rbac.spec.ts` `3/3`, `smoke.spec.ts` `1/1`) against built API (`:3001`) and Web (`:3000`) with zero accessibility violations. |
| `git ls-files .env` | `0` | **PASSED (empty)** | `.env` is untracked and gitignored. |
| `git grep -n -E "postgres(ql)?://[^ ]*:[^ ]*@"` | `0` | **PASSED (safe)** | Matches only `.env.example` placeholders (`CHANGE_ME_LOCAL_ONLY`) and `.github/workflows/ci.yml` ephemeral runner URLs (`attendpro_ci_only`, `postgres`). |
| **GitHub Actions CI (`m1-accounts` PR #1 head `d48c6c7`)** | — | **PASSED (`completed` / `success`)** | PR [#1](https://github.com/Deekshitkumar24/College-Attendance-App-VJIT/pull/1) · Run ID **`48554198633`** (https://github.com/Deekshitkumar24/College-Attendance-App-VJIT/actions/runs/48554198633), branch `m1-accounts`, SHA `d48c6c72d9003cd4595dc38967664dffab702441` (both Ubuntu Native Services and Windows PowerShell jobs `success`). |

## Known issues (S1 to S4)
- **KI-001 (S4 Low):** `eslint-config-next@16.5.1` peer warning (`eslint@^9` vs `eslint@10.16.0`); safe under root flat config.

## Pending approvals & open questions (`docs/DECISIONS.md`, `docs/OPEN_QUESTIONS.md`)
- **`SIGNOFF-M1`:** Open — awaiting PR CI + owner sign-off before merging `m1-accounts` to `main` or starting `PLAN-M2`.
- **Unconfirmed M1/Standing Decisions:** `D-14` (`DEFAULT, not yet confirmed`), proposed rate limits `10/15m` account & `100/15m` IP (`PROPOSED, NOT YET CONFIRMED`), `attendpro_rls_definer` / bootstrap challenge design (`PROPOSED, NOT YET CONFIRMED`), `G-01`–`G-04`, `G-06`, `ADR-002`, `ADR-004` (`DEFAULT, not yet confirmed`).
- **Original ZIP comparison:** Pending — no owner ZIP present in `E:\collegeattendance\`.
- **SMS / WhatsApp / Production Email:** Untested in development; student OTP uses Mailpit/email (`G-06`). Real provider integrations await `Q-10` credentials.

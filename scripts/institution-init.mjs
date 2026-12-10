import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Client } from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, '.env');
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

function getArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return fallback;
}

async function main() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error('DATABASE_URL is required.');
  }

  const actorIdentifier = getArg('--actor', getArg('--institutional-id'));
  const name = getArg('--name', 'VJIT Institution (Dev Baseline)');
  const shortName = getArg('--short-name', 'VJIT');
  const header = getArg('--header', null);
  const footer = getArg('--footer', null);
  const workingDays = (getArg('--working-days', 'MON,TUE,WED,THU,FRI,SAT') || 'MON,TUE,WED,THU,FRI,SAT')
    .split(',')
    .map((d) => d.trim().toUpperCase())
    .filter(Boolean);
  const periodsPerDay = Number(getArg('--periods-per-day', '8'));
  const baselineEffectiveFrom =
    getArg('--baseline-effective-from', new Date().toISOString().slice(0, 10)) ||
    new Date().toISOString().slice(0, 10);

  if (!actorIdentifier) {
    throw new Error('Provide --actor <institutional_id_or_email> of an active MAIN_ADMIN account.');
  }

  const client = new Client({ connectionString: dbUrl, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const idRes = await client.query(
      'SELECT user_id AS id, status FROM public.auth_lookup_login_identity($1)',
      [actorIdentifier],
    );
    const actor = idRes.rows[0];
    if (!actor || actor.status !== 'ACTIVE') {
      throw new Error('Active MAIN_ADMIN actor not found.');
    }

    const rolesRes = await client.query(
      'SELECT role, scope_type FROM public.auth_list_active_roles_for_user($1)',
      [actor.id],
    );
    const hasMainAdmin = rolesRes.rows.some(
      (r) => r.role === 'MAIN_ADMIN' && r.scope_type === 'INSTITUTION',
    );
    if (!hasMainAdmin) {
      throw new Error('Caller does not hold an active INSTITUTION-scoped MAIN_ADMIN role.');
    }

    await client.query('BEGIN');
    try {
      await client.query(
        "SELECT pg_catalog.set_config('app.user_id', $1, true), pg_catalog.set_config('app.active_role', 'MAIN_ADMIN', true)",
        [actor.id],
      );
      const res = await client.query(
        'SELECT ok, status_code FROM public.app_init_institution_profile($1, $2, $3, $4, $5::text[], $6::smallint, $7::date)',
        [
          name,
          shortName,
          header,
          footer,
          workingDays,
          periodsPerDay,
          baselineEffectiveFrom,
        ],
      );
      await client.query('COMMIT');

      const row = res.rows[0];
      if (!row?.ok) {
        console.error(`[institution:init] Rejected: ${row?.status_code ?? 'ALREADY_INITIALISED'}`);
        process.exit(1);
      }
      console.log(
        `[institution:init] Initialised singleton institution profile and 7 baseline status definitions from ${baselineEffectiveFrom}.`,
      );
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('[institution:init] Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});

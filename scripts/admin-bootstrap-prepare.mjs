import 'dotenv/config';
import crypto from 'node:crypto';
import { Client } from 'pg';
import { sha256Hex } from './lib/security-primitives.mjs';

function buildTargetAdminUrl(adminBaseUrl, targetUrl) {
  if (!targetUrl) {
    return adminBaseUrl;
  }
  const parsedAdmin = new URL(adminBaseUrl);
  const parsedTarget = new URL(targetUrl);
  parsedAdmin.pathname = parsedTarget.pathname;
  return parsedAdmin.toString();
}

async function main() {
  const adminBaseUrl = process.env.DATABASE_ADMIN_URL;
  const targetDbUrl = process.env.DATABASE_URL;
  if (!adminBaseUrl) {
    console.error('[admin:bootstrap:prepare] DATABASE_ADMIN_URL is required.');
    process.exit(1);
  }

  const targetAdminUrl = buildTargetAdminUrl(adminBaseUrl, targetDbUrl);
  const client = new Client({ connectionString: targetAdminUrl, connectionTimeoutMillis: 5000 });
  await client.connect();

  try {
    const existsRes = await client.query('SELECT public.auth_main_admin_exists() AS exists');
    if (existsRes.rows[0]?.exists === true) {
      console.error('[admin:bootstrap:prepare] Refused: an active MAIN_ADMIN already exists.');
      process.exit(1);
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    await client.query('BEGIN');
    await client.query(
      'UPDATE public.admin_bootstrap_challenges SET consumed_at = pg_catalog.now() WHERE consumed_at IS NULL',
    );
    await client.query(
      'INSERT INTO public.admin_bootstrap_challenges (token_hash, expires_at) VALUES ($1, $2)',
      [tokenHash, expiresAt.toISOString()],
    );
    await client.query('COMMIT');

    console.log('[admin:bootstrap:prepare] One-time Main Admin bootstrap challenge created.');
    console.log(`[admin:bootstrap:prepare] Expires at: ${expiresAt.toISOString()}`);
    console.log('[admin:bootstrap:prepare] Supply this token ONCE to npm run admin:bootstrap (never commit or log):');
    console.log(rawToken);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    console.error('[admin:bootstrap:prepare] Failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();


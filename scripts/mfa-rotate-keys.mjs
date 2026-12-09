import 'dotenv/config';
import crypto from 'node:crypto';
import { Client } from 'pg';
import { decryptMfaSecret, encryptMfaSecret, loadKeyRing } from './lib/security-primitives.mjs';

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
  const dryRun = process.argv.includes('--dry-run');
  const adminBaseUrl = process.env.DATABASE_ADMIN_URL;
  if (!adminBaseUrl) {
    console.error('[mfa:rotate-keys] DATABASE_ADMIN_URL is required for offline key rotation.');
    process.exit(1);
  }

  let keyRing;
  try {
    keyRing = loadKeyRing(process.env);
  } catch (err) {
    console.error('[mfa:rotate-keys] Key config error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  }

  const targetAdminUrl = buildTargetAdminUrl(adminBaseUrl, process.env.DATABASE_URL);
  const client = new Client({ connectionString: targetAdminUrl, connectionTimeoutMillis: 5000 });
  await client.connect();

  try {
    const res = await client.query(
      'SELECT id, mfa_secret_enc FROM public.users WHERE mfa_secret_enc IS NOT NULL',
    );

    let rotated = 0;
    let skippedCurrent = 0;

    if (!dryRun) {
      await client.query('BEGIN');
    }

    for (const row of res.rows) {
      const [ver] = String(row.mfa_secret_enc).split(':');
      if (ver === keyRing.activeVersion) {
        skippedCurrent += 1;
        continue;
      }
      const plaintext = decryptMfaSecret(row.mfa_secret_enc, keyRing);
      const reWrapped = encryptMfaSecret(plaintext, keyRing);
      const verifyPlain = decryptMfaSecret(reWrapped, keyRing);
      if (verifyPlain !== plaintext) {
        throw new Error(`Re-encryption round-trip mismatch for user ${row.id}`);
      }
      if (!dryRun) {
        await client.query(
          'UPDATE public.users SET mfa_secret_enc = $1, updated_at = pg_catalog.now() WHERE id = $2',
          [reWrapped, row.id],
        );
      }
      rotated += 1;
    }

    if (!dryRun) {
      await client.query(
        `INSERT INTO public.audit_events (
          actor_id, actor_role, entity_type, entity_id, action, new_json, reason, correlation_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          null,
          null,
          'SecurityKey',
          keyRing.activeVersion,
          'security.mfa_keys_rotated',
          JSON.stringify({ activeVersion: keyRing.activeVersion, rotated, skippedCurrent }),
          'Offline MFA encryption key version rotation',
          crypto.randomUUID(),
        ],
      );
      await client.query('COMMIT');
    }

    console.log(
      `[mfa:rotate-keys] Completed (${dryRun ? 'dry-run' : 'committed'}): rotated=${rotated}, already_on_${keyRing.activeVersion}=${skippedCurrent}.`,
    );
  } catch (err) {
    if (!dryRun) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore rollback error
      }
    }
    console.error('[mfa:rotate-keys] Failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();


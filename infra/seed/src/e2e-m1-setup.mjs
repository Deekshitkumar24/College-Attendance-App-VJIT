import 'dotenv/config';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import { Client } from 'pg';
import {
  encryptMfaSecret,
  generateBase32Secret,
  generateRecoveryCodes,
  loadKeyRing,
  sha256Hex,
} from '../../../scripts/lib/security-primitives.mjs';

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
  if (!adminBaseUrl) {
    throw new Error('DATABASE_ADMIN_URL is required for E2E synthetic setup.');
  }

  const targetAdminUrl = buildTargetAdminUrl(adminBaseUrl, process.env.DATABASE_URL);
  const client = new Client({ connectionString: targetAdminUrl, connectionTimeoutMillis: 5000 });
  await client.connect();

  try {
    const keyRing = loadKeyRing(process.env);
    const adminPassword = 'E2eAdmin!Pass2026';
    const dualPassword = 'E2eDual!Pass2026';
    const adminHash = await argon2.hash(adminPassword, { type: argon2.argon2id });
    const dualHash = await argon2.hash(dualPassword, { type: argon2.argon2id });
    const totpSecret = generateBase32Secret(20);
    const encSecret = encryptMfaSecret(totpSecret, keyRing);

    await client.query('BEGIN');

    // Ensure E2E-ADM-01
    let adminId;
    const existingAdmin = await client.query(
      "SELECT id FROM public.users WHERE institutional_id = 'E2E-ADM-01' LIMIT 1",
    );
    if (existingAdmin.rows[0]) {
      adminId = existingAdmin.rows[0].id;
      await client.query(
        `UPDATE public.users
         SET password_hash = $1, mfa_enabled = true, mfa_secret_enc = $2,
             status = 'ACTIVE', failed_login_count = 0, locked_until = NULL,
             last_active_role = 'MAIN_ADMIN', updated_at = pg_catalog.now()
         WHERE id = $3`,
        [adminHash, encSecret, adminId],
      );
    } else {
      const ins = await client.query(
        `INSERT INTO public.users (
          institutional_id, full_name, email, password_hash, mfa_enabled, mfa_secret_enc, status, last_active_role
        ) VALUES ($1, $2, $3, $4, true, $5, 'ACTIVE', 'MAIN_ADMIN')
        RETURNING id`,
        ['E2E-ADM-01', 'E2E Main Admin', 'e2e-admin@attendpro.local', adminHash, encSecret],
      );
      adminId = ins.rows[0].id;
      await client.query(
        `INSERT INTO public.role_assignments (user_id, role, scope_type, granted_by_id, reason)
         VALUES ($1, 'MAIN_ADMIN', 'INSTITUTION', $1, 'E2E synthetic admin')
         ON CONFLICT DO NOTHING`,
        [adminId],
      );
    }

    const batchId = crypto.randomUUID();
    await client.query(
      'UPDATE public.mfa_recovery_codes SET revoked_at = pg_catalog.now() WHERE user_id = $1 AND revoked_at IS NULL',
      [adminId],
    );
    for (const code of generateRecoveryCodes(10)) {
      await client.query(
        'INSERT INTO public.mfa_recovery_codes (user_id, batch_id, code_hash) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [adminId, batchId, sha256Hex(code)],
      );
    }

    // Ensure E2E-DUAL-01 (INCHARGE + FACULTY)
    const deptA = '11111111-1111-4111-8111-111111111111';
    let dualId;
    const existingDual = await client.query(
      "SELECT id FROM public.users WHERE institutional_id = 'E2E-DUAL-01' LIMIT 1",
    );
    if (existingDual.rows[0]) {
      dualId = existingDual.rows[0].id;
      await client.query(
        `UPDATE public.users
         SET password_hash = $1, mfa_enabled = false, mfa_secret_enc = NULL,
             status = 'ACTIVE', failed_login_count = 0, locked_until = NULL,
             last_active_role = 'INCHARGE', updated_at = pg_catalog.now()
         WHERE id = $2`,
        [dualHash, dualId],
      );
    } else {
      const ins = await client.query(
        `INSERT INTO public.users (
          institutional_id, full_name, email, password_hash, mfa_enabled, status, last_active_role
        ) VALUES ($1, $2, $3, $4, false, 'ACTIVE', 'INCHARGE')
        RETURNING id`,
        ['E2E-DUAL-01', 'E2E Dual Faculty', 'e2e-dual@attendpro.local', dualHash],
      );
      dualId = ins.rows[0].id;
      await client.query(
        `INSERT INTO public.role_assignments (user_id, role, scope_type, scope_id, granted_by_id, reason)
         VALUES
           ($1, 'INCHARGE', 'DEPARTMENT', $2, $3, 'E2E synthetic dual incharge'),
           ($1, 'FACULTY', 'DEPARTMENT', $2, $3, 'E2E synthetic dual faculty')
         ON CONFLICT DO NOTHING`,
        [dualId, deptA, adminId],
      );
    }

    await client.query('COMMIT');
    console.log(
      JSON.stringify({
        admin: { institutionalId: 'E2E-ADM-01', password: adminPassword, totpSecret },
        dual: { institutionalId: 'E2E-DUAL-01', password: dualPassword },
      }),
    );
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

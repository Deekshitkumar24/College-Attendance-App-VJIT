import 'dotenv/config';
import { stdin as input, stdout as output } from 'node:process';
import argon2 from 'argon2';
import { Client } from 'pg';
import { collectBootstrapInputs, parseBootstrapCliArgs } from './lib/bootstrap-input.mjs';
import {
  encryptMfaSecret,
  generateBase32Secret,
  generateRecoveryCodes,
  loadKeyRing,
  maskEmailForCli,
  sha256Hex,
  validateBootstrapPassword,
} from './lib/security-primitives.mjs';

async function main() {
  let args;
  try {
    args = parseBootstrapCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[admin:bootstrap] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('[admin:bootstrap] DATABASE_URL (attendpro_app) is required.');
    process.exit(1);
  }

  let keyRing;
  try {
    keyRing = loadKeyRing(process.env);
  } catch (err) {
    console.error(
      '[admin:bootstrap] Key configuration error:',
      err instanceof Error ? err.message : String(err),
    );
    process.exit(1);
  }

  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  await client.connect();

  try {
    const existsRes = await client.query('SELECT public.auth_main_admin_exists() AS exists');
    if (existsRes.rows[0]?.exists === true) {
      console.error('[admin:bootstrap] Refused: a MAIN_ADMIN already exists. Run once only.');
      process.exit(1);
    }

    const details = await collectBootstrapInputs({ args, input, output });

    const passwordError = validateBootstrapPassword(details.password);
    if (passwordError) {
      console.error(`[admin:bootstrap] ${passwordError}`);
      process.exit(1);
    }
    if (!details.institutionalId || !details.fullName || !details.email) {
      console.error('[admin:bootstrap] institutionalId, fullName, and email are required.');
      process.exit(1);
    }

    const passwordHash = await argon2.hash(details.password, { type: argon2.argon2id });
    const totpSecret = generateBase32Secret(20);
    const mfaSecretEnc = encryptMfaSecret(totpSecret, keyRing);
    const recoveryCodes = generateRecoveryCodes(10);
    const recoveryHashes = recoveryCodes.map((code) => sha256Hex(code));
    const tokenHash = sha256Hex(details.token);

    await client.query('BEGIN');
    const res = await client.query(
      'SELECT ok, status_code, user_id, attempts_remaining FROM public.auth_create_initial_main_admin($1, $2, $3, $4, $5, $6, $7, $8)',
      [
        tokenHash,
        details.institutionalId,
        details.fullName,
        details.email,
        details.phone || null,
        passwordHash,
        mfaSecretEnc,
        recoveryHashes,
      ],
    );
    await client.query('COMMIT');

    const row = res.rows[0];
    if (!row || row.ok !== true) {
      const status = row?.status_code || 'BOOTSTRAP_FAILED';
      const remaining = row?.attempts_remaining ?? 0;
      console.error(
        `[admin:bootstrap] Bootstrap rejected (${status}). Attempts remaining: ${remaining}.`,
      );
      process.exit(1);
    }

    const issuer = 'AttendPro';
    const otpauthUri = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(details.email)}?secret=${totpSecret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

    console.log('[admin:bootstrap] Initial MAIN_ADMIN created successfully.');
    console.log(`[admin:bootstrap] User ID: ${row.user_id}`);
    console.log(`[admin:bootstrap] Institutional ID: ${details.institutionalId}`);
    console.log(`[admin:bootstrap] Email (masked): ${maskEmailForCli(details.email)}`);
    console.log(`[admin:bootstrap] TOTP Secret (Base32): ${totpSecret}`);
    console.log(`[admin:bootstrap] TOTP Provisioning URI: ${otpauthUri}`);
    console.log('[admin:bootstrap] Recovery codes (shown ONCE — store offline securely):');
    for (const code of recoveryCodes) {
      console.log(`  ${code}`);
    }
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    console.error('[admin:bootstrap] Error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { Client } from 'pg';
import { applyPostMigrationHardening } from './lib/apply-db-hardening.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, '.env');
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

function assertSafeIdentifier(value, label) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
    throw new Error(`Unsafe PostgreSQL identifier for ${label}: ${value}`);
  }
  return value;
}

function replaceDbInUrl(baseUrl, dbName) {
  const url = new URL(baseUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
}

async function main() {
  const adminBaseUrl =
    process.env.DATABASE_ADMIN_URL || 'postgresql://postgres@localhost:5432/postgres';
  const testDbUrl = process.env.TEST_DATABASE_URL;
  if (!testDbUrl) {
    throw new Error('TEST_DATABASE_URL is required. Copy .env.example to .env and configure it.');
  }

  const parsedTest = new URL(testDbUrl);
  const testDbName = assertSafeIdentifier(parsedTest.pathname.replace(/^\//, ''), 'testDatabase');
  const appUser = assertSafeIdentifier(
    decodeURIComponent(parsedTest.username || 'attendpro_app'),
    'appUser',
  );
  const appPassword = decodeURIComponent(parsedTest.password || 'attendpro_dev_local_only');
  const testAdminUrl = replaceDbInUrl(adminBaseUrl, testDbName);

  const adminClient = new Client({
    connectionString: adminBaseUrl,
    connectionTimeoutMillis: 5000,
  });
  await adminClient.connect();

  try {
    const roleCheck = await adminClient.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [
      appUser,
    ]);
    if (roleCheck.rowCount === 0) {
      const escapedPass = appPassword.replace(/'/g, "''");
      await adminClient.query(
        `CREATE ROLE "${appUser}" WITH LOGIN PASSWORD '${escapedPass}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`,
      );
    }

    const definerCheck = await adminClient.query(
      'SELECT 1 FROM pg_roles WHERE rolname = $1',
      ['attendpro_rls_definer'],
    );
    if (definerCheck.rowCount === 0) {
      await adminClient.query(
        'CREATE ROLE "attendpro_rls_definer" NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS',
      );
    }

    await adminClient.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [testDbName],
    );
    await adminClient.query(`DROP DATABASE IF EXISTS "${testDbName}"`);
    await adminClient.query(`CREATE DATABASE "${testDbName}"`);
    console.log(`[test:int] Created fresh test database "${testDbName}".`);
  } finally {
    await adminClient.end();
  }

  function runPnpm(args, extraEnv = {}) {
    if (process.platform === 'win32') {
      execFileSync('cmd.exe', ['/c', 'pnpm', ...args], {
        cwd: rootDir,
        stdio: 'inherit',
        env: { ...process.env, ...extraEnv },
      });
    } else {
      execFileSync('pnpm', args, {
        cwd: rootDir,
        stdio: 'inherit',
        env: { ...process.env, ...extraEnv },
      });
    }
  }

  try {
    runPnpm(['--filter', '@attendpro/db', 'exec', 'prisma', 'migrate', 'deploy'], {
      DATABASE_ADMIN_URL: testAdminUrl,
    });

    const testAdminClient = new Client({
      connectionString: testAdminUrl,
      connectionTimeoutMillis: 5000,
    });
    await testAdminClient.connect();
    try {
      await applyPostMigrationHardening(testAdminClient, { appUser, dbName: testDbName });
    } finally {
      await testAdminClient.end();
    }

    runPnpm(['--filter', '@attendpro/api', 'test:int'], {
      DATABASE_URL: testDbUrl,
      DATABASE_ADMIN_URL: testAdminUrl,
    });
  } finally {
    const cleanupClient = new Client({
      connectionString: adminBaseUrl,
      connectionTimeoutMillis: 5000,
    });
    await cleanupClient.connect();
    try {
      await cleanupClient.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [testDbName],
      );
      await cleanupClient.query(`DROP DATABASE IF EXISTS "${testDbName}"`);
      console.log(`[test:int] Dropped ephemeral test database "${testDbName}".`);
    } finally {
      await cleanupClient.end();
    }
  }
}

main().catch((err) => {
  console.error('[test:int] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});


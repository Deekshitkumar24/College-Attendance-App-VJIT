import { execFileSync } from 'node:child_process';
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

function assertSafeIdentifier(value, label) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
    throw new Error(`Unsafe PostgreSQL identifier for ${label}: ${value}`);
  }
  return value;
}

function buildAdminUrlForDb(adminBaseUrl, targetDbName) {
  const url = new URL(adminBaseUrl);
  url.pathname = `/${targetDbName}`;
  return url.toString();
}

async function ensureRoleAndDatabase(adminUrl, targetDbUrl) {
  const parsedTarget = new URL(targetDbUrl);
  const dbName = assertSafeIdentifier(parsedTarget.pathname.replace(/^\//, ''), 'database');
  const appUser = assertSafeIdentifier(
    decodeURIComponent(parsedTarget.username || 'attendpro_app'),
    'appUser',
  );
  const appPassword = decodeURIComponent(parsedTarget.password || 'attendpro_dev_local_only');

  const adminClient = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 5000 });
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
      console.log(`[db:migrate] Created non-owner PostgreSQL role "${appUser}" (NOBYPASSRLS).`);
    } else {
      console.log(`[db:migrate] Non-owner role "${appUser}" already exists.`);
    }

    const dbCheck = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      dbName,
    ]);
    if (dbCheck.rowCount === 0) {
      await adminClient.query(`CREATE DATABASE "${dbName}"`);
      console.log(`[db:migrate] Created database "${dbName}".`);
    } else {
      console.log(`[db:migrate] Database "${dbName}" already exists.`);
    }
  } finally {
    await adminClient.end();
  }

  return { dbName, appUser };
}

async function grantAppPrivileges(targetAdminUrl, appUser) {
  const dbClient = new Client({ connectionString: targetAdminUrl, connectionTimeoutMillis: 5000 });
  await dbClient.connect();
  try {
    await dbClient.query(`GRANT USAGE ON SCHEMA public TO "${appUser}"`);
    await dbClient.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${appUser}"`,
    );
    await dbClient.query(
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${appUser}"`,
    );
    await dbClient.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${appUser}"`,
    );
    await dbClient.query(
      `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "${appUser}"`,
    );
    console.log(`[db:migrate] Granted non-owner table/sequence privileges to "${appUser}".`);
  } finally {
    await dbClient.end();
  }
}

async function main() {
  const adminUrl = process.env.DATABASE_ADMIN_URL || 'postgresql://postgres@localhost:5432/postgres';
  const targetUrl = process.env.DATABASE_URL;
  if (!targetUrl) {
    throw new Error('DATABASE_URL is required. Copy .env.example to .env and configure it.');
  }

  const { dbName, appUser } = await ensureRoleAndDatabase(adminUrl, targetUrl);
  const targetAdminUrl = buildAdminUrlForDb(adminUrl, dbName);

  const dbPkgDir = path.join(rootDir, 'packages', 'db');

  console.log(`[db:migrate] Applying Prisma migrations to "${dbName}"...`);
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/c', 'pnpm', 'exec', 'prisma', 'migrate', 'deploy'], {
      cwd: dbPkgDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        DATABASE_ADMIN_URL: targetAdminUrl,
      },
    });
  } else {
    execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
      cwd: dbPkgDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        DATABASE_ADMIN_URL: targetAdminUrl,
      },
    });
  }

  await grantAppPrivileges(targetAdminUrl, appUser);
  console.log('[db:migrate] Done.');
}

main().catch((error) => {
  console.error('[db:migrate] Error:', error instanceof Error ? error.message : error);
  process.exit(1);
});


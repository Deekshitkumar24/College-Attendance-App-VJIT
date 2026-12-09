import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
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

const results = [];

function record(name, ok, detail, fix = '') {
  results.push({ name, ok, detail, fix });
}

function checkNodeAndPnpm() {
  const major = Number(process.versions.node.split('.')[0]);
  record(
    'Node.js >= 24',
    major >= 24,
    `Detected Node.js ${process.version}`,
    'Install Node.js 24 LTS from https://nodejs.org/',
  );

  try {
    const ver =
      process.platform === 'win32'
        ? execFileSync('cmd.exe', ['/c', 'pnpm', '-v'], { encoding: 'utf8' }).trim()
        : execFileSync('pnpm', ['-v'], { encoding: 'utf8' }).trim();
    const pnpmMajor = Number(ver.split('.')[0]);
    record('pnpm >= 10', pnpmMajor >= 10, `Detected pnpm ${ver}`, 'Run: corepack enable pnpm');
  } catch (err) {
    record(
      'pnpm >= 10',
      false,
      `pnpm not found: ${err instanceof Error ? err.message : 'unknown'}`,
      'Install pnpm 10 via corepack or npm install -g pnpm@10',
    );
  }
}

async function checkPostgres() {
  const winPsql = 'C:\\Program Files\\PostgreSQL\\16\\bin\\psql.exe';
  const hasPgDir = process.platform !== 'win32' || fs.existsSync(winPsql);
  const dbUrl =
    process.env.DATABASE_URL ||
    process.env.DATABASE_ADMIN_URL ||
    'postgresql://postgres@localhost:5432/postgres';

  if (!hasPgDir) {
    record(
      'PostgreSQL 16',
      false,
      `Expected PostgreSQL 16 at ${winPsql}, but it was not found.`,
      'Install PostgreSQL 16 natively on Windows (winget install PostgreSQL.PostgreSQL.16) on port 5432.',
    );
    return;
  }

  const client = new Client({ connectionString: dbUrl, connectionTimeoutMillis: 2500 });
  try {
    await client.connect();
    await client.query('SELECT 1');
    record(
      'PostgreSQL 16',
      true,
      `Connected to PostgreSQL 16 (${process.platform === 'win32' ? winPsql : 'native'})`,
    );
  } catch (err) {
    // Fallback check against admin URL in case DATABASE_URL points to un-migrated DB
    const adminUrl = process.env.DATABASE_ADMIN_URL;
    if (adminUrl && adminUrl !== dbUrl) {
      const adminClient = new Client({ connectionString: adminUrl, connectionTimeoutMillis: 2500 });
      try {
        await adminClient.connect();
        await adminClient.query('SELECT 1');
        record(
          'PostgreSQL 16',
          true,
          `PostgreSQL 16 server reachable at admin URL (run "pnpm db:migrate" to initialize attendpro DB & attendpro_app role).`,
        );
        return;
      } catch {
        // fall through to failure
      } finally {
        await adminClient.end().catch(() => undefined);
      }
    }
    record(
      'PostgreSQL 16',
      false,
      `PostgreSQL connection failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      'Start the postgresql-x64-16 Windows service and verify DATABASE_URL / DATABASE_ADMIN_URL in .env.',
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}

function checkTcp(host, port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok, errMsg = '') => {
      if (!done) {
        done = true;
        socket.destroy();
        resolve({ ok, errMsg });
      }
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, `Timed out connecting to ${host}:${port}`));
    socket.once('error', (err) => finish(false, err.message || err.code || 'connection refused'));
    socket.connect(port, host);
  });
}

async function checkRedisMemurai() {
  const redisUrl = new URL(process.env.REDIS_URL || 'redis://localhost:6379');
  const host = redisUrl.hostname || 'localhost';
  const port = Number(redisUrl.port || '6379');

  let memuraiInstalled = false;
  if (process.platform === 'win32') {
    const memuraiBin = 'C:\\Program Files\\Memurai\\memurai.exe';
    memuraiInstalled = fs.existsSync(memuraiBin);
    if (!memuraiInstalled) {
      try {
        const scOut = execFileSync('sc.exe', ['query', 'Memurai'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        memuraiInstalled = /SERVICE_NAME:\s*Memurai/i.test(scOut);
      } catch {
        memuraiInstalled = false;
      }
    }
  }

  const tcp = await checkTcp(host, port);
  if (tcp.ok) {
    record(
      'Redis / Memurai Developer',
      true,
      `Redis-compatible server reachable on ${host}:${port}${memuraiInstalled ? ' (Memurai service detected)' : ''}`,
    );
    return;
  }

  const reason =
    process.platform === 'win32' && !memuraiInstalled
      ? `Memurai Developer is not installed and nothing is listening on ${host}:${port}.`
      : `Redis/Memurai is not reachable on ${host}:${port} (${tcp.errMsg}).`;

  record(
    'Redis / Memurai Developer',
    false,
    reason,
    'Install Memurai Developer natively on Windows (https://www.memurai.com/get-memurai or winget install Memurai.MemuraiDeveloper), verify the Memurai Windows service is Running on port 6379, then re-run pnpm services:check.',
  );
}

function findExecutableOnPath(names) {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

async function checkMailpit() {
  const configuredPath = (process.env.MAILPIT_PATH || '').trim();
  let resolvedBinary;

  if (configuredPath) {
    if (fs.existsSync(configuredPath)) {
      resolvedBinary = configuredPath;
    } else {
      record(
        'Mailpit',
        false,
        `MAILPIT_PATH is set to "${configuredPath}", but that file does not exist.`,
        'Set MAILPIT_PATH in .env to the valid mailpit.exe path, or place mailpit.exe on PATH and run it.',
      );
      return;
    }
  } else {
    resolvedBinary = findExecutableOnPath(
      process.platform === 'win32' ? ['mailpit.exe', 'mailpit.cmd'] : ['mailpit'],
    );
  }

  const smtpHost = process.env.SMTP_HOST || 'localhost';
  const smtpPort = Number(process.env.SMTP_PORT || '1025');
  const tcp = await checkTcp(smtpHost, smtpPort);

  if (!resolvedBinary) {
    record(
      'Mailpit',
      false,
      `Mailpit executable not found via MAILPIT_PATH or PATH (SMTP ${smtpHost}:${smtpPort} ${tcp.ok ? 'is open' : 'is closed'}).`,
      'Download the standalone Mailpit Windows binary from https://github.com/axllent/mailpit/releases, place it on PATH or set MAILPIT_PATH in .env, and start mailpit.exe (SMTP :1025, UI :8025).',
    );
    return;
  }

  if (!tcp.ok) {
    record(
      'Mailpit',
      false,
      `Mailpit binary found at "${resolvedBinary}", but SMTP port ${smtpHost}:${smtpPort} is not listening (${tcp.errMsg}).`,
      `Start Mailpit ("${resolvedBinary}") so SMTP (:1025) and web UI (:8025) are active.`,
    );
    return;
  }

  record(
    'Mailpit',
    true,
    `Mailpit binary at "${resolvedBinary}" and SMTP reachable at ${smtpHost}:${smtpPort}`,
  );
}

function checkLocalStorage() {
  const configured = process.env.LOCAL_STORAGE_PATH || '.local-storage';
  const storageDir = path.isAbsolute(configured)
    ? configured
    : path.resolve(rootDir, configured);
  const probe = path.join(storageDir, `.services-check-${process.pid}.tmp`);

  try {
    fs.mkdirSync(storageDir, { recursive: true });
    fs.writeFileSync(probe, 'ok', 'utf8');
    const readBack = fs.readFileSync(probe, 'utf8');
    fs.unlinkSync(probe);
    if (readBack !== 'ok') {
      throw new Error('Read/write mismatch');
    }
    record('Local storage (.local-storage/)', true, `Writable directory at ${storageDir}`);
  } catch (err) {
    record(
      'Local storage (.local-storage/)',
      false,
      `Storage probe failed at ${storageDir}: ${err instanceof Error ? err.message : 'unknown'}`,
      'Ensure LOCAL_STORAGE_PATH points to a writable directory.',
    );
  }
}

async function main() {
  checkNodeAndPnpm();
  await checkPostgres();
  await checkRedisMemurai();
  await checkMailpit();
  checkLocalStorage();

  console.log('\n=== AttendPro M0 Native Services Check (No Docker) ===\n');
  let allPassed = true;
  for (const r of results) {
    const tag = r.ok ? '[PASS]' : '[FAIL]';
    console.log(`${tag} ${r.name}: ${r.detail}`);
    if (!r.ok) {
      allPassed = false;
      console.log(`       Fix: ${r.fix}`);
    }
  }
  console.log('');

  if (!allPassed) {
    console.error('[services:check] One or more required local services are missing or stopped.');
    process.exit(1);
  }
  console.log('[services:check] All local services verified.');
}

main().catch((err) => {
  console.error('[services:check] Unexpected error:', err);
  process.exit(1);
});

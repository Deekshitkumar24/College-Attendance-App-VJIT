import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, '.env');
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

const seedDir = path.join(rootDir, 'infra', 'seed');

if (process.platform === 'win32') {
  execFileSync('cmd.exe', ['/c', 'pnpm', 'exec', 'tsx', 'src/dev-seed.ts'], {
    cwd: seedDir,
    stdio: 'inherit',
    env: process.env,
  });
} else {
  execFileSync('pnpm', ['exec', 'tsx', 'src/dev-seed.ts'], {
    cwd: seedDir,
    stdio: 'inherit',
    env: process.env,
  });
}


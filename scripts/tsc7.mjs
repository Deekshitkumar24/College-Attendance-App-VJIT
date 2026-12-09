import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pkgJsonPath = require.resolve('typescript-v7/package.json');
const tscBinPath = path.join(path.dirname(pkgJsonPath), 'bin', 'tsc');

const result = spawnSync(process.execPath, [tscBinPath, ...process.argv.slice(2)], {
  stdio: 'inherit',
  cwd: process.cwd(),
  env: process.env,
});

process.exit(result.status ?? 1);


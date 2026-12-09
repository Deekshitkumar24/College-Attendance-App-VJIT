import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const guardScript = path.join(rootDir, 'scripts', 'guard-mock-data.mjs');
const tempProbePath = path.join(rootDir, 'apps', 'web', 'src', '.guard-probe-temp.ts');

function runGuard() {
  return execFileSync(process.execPath, [guardScript], {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// 1. Clean state must pass first
const cleanOutput = runGuard();
assert.match(cleanOutput, /PASSED/);

// 2. Plant a GUARD-02 marker in a temporary production file and expect failure
let failedAsExpected = false;
let failureOutput = '';
try {
  fs.writeFileSync(
    tempProbePath,
    'export const probe = { source: "mockData" };\n',
    'utf8',
  );

  try {
    runGuard();
  } catch (err) {
    failedAsExpected = true;
    failureOutput = `${err.stdout ?? ''}${err.stderr ?? ''}`;
  }
} finally {
  fs.rmSync(tempProbePath, { force: true });
}

assert.equal(failedAsExpected, true, 'Expected guard-mock-data to fail when marker is planted');
assert.match(failureOutput, /GUARD-02/);
assert.match(failureOutput, /mockData/);

// 3. After removing the marker, guard must pass again
const postCleanupOutput = runGuard();
assert.match(postCleanupOutput, /PASSED/);

console.log('[guard:mock:test] PASSED — Planted marker triggered GUARD-02 failure and cleanup restored pass.');


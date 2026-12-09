import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const TARGET_SOURCE_DIRS = [
  path.join(rootDir, 'apps', 'web', 'src'),
  path.join(rootDir, 'apps', 'api', 'src'),
  path.join(rootDir, 'apps', 'worker', 'src'),
  path.join(rootDir, 'packages', 'domain', 'src'),
  path.join(rootDir, 'packages', 'shared', 'src'),
  path.join(rootDir, 'packages', 'db', 'src'),
];

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

// GUARD-02 markers from ADDENDUM_01 section 5.1
const MOCK_MARKERS = [
  'mockData',
  'sampleData',
  'dummy',
  'fakeData',
  'lorem',
  'placeholderChart',
];

// GUARD-01 forbidden imports in production source paths
const FORBIDDEN_IMPORT_PATTERNS = [
  /(?:from\s+['"][^'"]*(?:infra\/seed|__fixtures__)[^'"]*['"]|require\(\s*['"][^'"]*(?:infra\/seed|__fixtures__)[^'"]*['"]\s*\))/i,
];

function isTestOrFixtureFile(filePath) {
  const normalized = filePath.replace(/\\/g, '/');
  const base = path.basename(normalized);
  if (
    normalized.includes('/__tests__/') ||
    normalized.includes('/__fixtures__/') ||
    normalized.includes('/infra/seed/')
  ) {
    return true;
  }
  return /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(base);
}

function walkFiles(dir, collector = []) {
  if (!fs.existsSync(dir)) {
    return collector;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.next') {
        continue;
      }
      walkFiles(fullPath, collector);
    } else if (entry.isFile()) {
      if (SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        collector.push(fullPath);
      }
    }
  }
  return collector;
}

export function scanForViolations(dirs = TARGET_SOURCE_DIRS) {
  const violations = [];

  for (const dir of dirs) {
    const files = walkFiles(dir);
    for (const filePath of files) {
      if (isTestOrFixtureFile(filePath)) {
        continue;
      }
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = content.split(/\r?\n/);
      const relPath = path.relative(rootDir, filePath).replace(/\\/g, '/');

      lines.forEach((line, index) => {
        const lineNo = index + 1;
        for (const pattern of FORBIDDEN_IMPORT_PATTERNS) {
          if (pattern.test(line)) {
            violations.push({
              rule: 'GUARD-01',
              file: relPath,
              line: lineNo,
              marker: 'infra/seed or __fixtures__ import',
            });
          }
        }
        for (const marker of MOCK_MARKERS) {
          const markerRegex = new RegExp(`\\b${marker}\\b`, 'i');
          if (markerRegex.test(line)) {
            violations.push({
              rule: 'GUARD-02',
              file: relPath,
              line: lineNo,
              marker,
            });
          }
        }
      });
    }
  }

  return violations;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const violations = scanForViolations();
  if (violations.length > 0) {
    console.error('[guard:mock] FAILED — Mock-data or seed-import violation(s) detected:');
    for (const v of violations) {
      console.error(`  - [${v.rule}] ${v.file}:${v.line} matched "${v.marker}"`);
    }
    process.exit(1);
  }
  console.log('[guard:mock] PASSED — Zero GUARD-01 / GUARD-02 violations in production sources.');
}


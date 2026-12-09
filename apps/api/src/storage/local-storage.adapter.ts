import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DependencyHealth } from '@attendpro/shared';
import type { StoragePort } from './storage.port.js';

function resolveWorkspaceRoot(): string {
  let current = process.cwd();
  for (let i = 0; i < 4; i += 1) {
    if (fsSync.existsSync(path.join(current, 'pnpm-workspace.yaml'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return process.cwd();
}

export class LocalStorageAdapter implements StoragePort {
  private readonly baseDir: string;

  constructor(baseDir?: string) {
    const configured = baseDir || process.env.LOCAL_STORAGE_PATH || '.local-storage';
    this.baseDir = path.isAbsolute(configured)
      ? configured
      : path.resolve(resolveWorkspaceRoot(), configured);
  }

  driverName(): string {
    return 'local';
  }

  async checkHealth(): Promise<DependencyHealth> {
    const start = performance.now();
    const probeFile = path.join(this.baseDir, `.health-probe-${process.pid}-${Date.now()}.tmp`);
    try {
      await fs.mkdir(this.baseDir, { recursive: true });
      await fs.writeFile(probeFile, 'attendpro-storage-ok', 'utf8');
      const content = await fs.readFile(probeFile, 'utf8');
      await fs.unlink(probeFile);
      if (content !== 'attendpro-storage-ok') {
        return {
          status: 'down',
          latencyMs: Math.round(performance.now() - start),
          detail: `Local storage read/write mismatch at ${this.baseDir}`,
        };
      }
      return {
        status: 'up',
        latencyMs: Math.round(performance.now() - start),
        detail: `Local storage writable at ${this.baseDir}`,
      };
    } catch (error) {
      return {
        status: 'down',
        latencyMs: null,
        detail: `Local storage check failed at ${this.baseDir}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      };
    }
  }
}


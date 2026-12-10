import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DependencyHealth } from '@attendpro/shared';
import type { StoragePort, StoredObjectMeta } from './storage.port.js';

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
      ? path.resolve(configured)
      : path.resolve(resolveWorkspaceRoot(), configured);
  }

  private resolveSafePath(objectKey: string): string {
    const clean = objectKey.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean || clean.includes('..') || path.isAbsolute(objectKey)) {
      throw new Error(`STORAGE_INVALID_KEY:${objectKey}`);
    }
    const resolved = path.resolve(this.baseDir, clean);
    const relative = path.relative(this.baseDir, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`STORAGE_PATH_TRAVERSAL_BLOCKED:${objectKey}`);
    }
    return resolved;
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

  async putObject(key: string, data: Buffer): Promise<StoredObjectMeta> {
    const targetPath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, data);
    const sha256 = crypto.createHash('sha256').update(data).digest('hex');
    return {
      key,
      sha256,
      sizeBytes: data.length,
    };
  }

  async getObject(key: string): Promise<Buffer> {
    const targetPath = this.resolveSafePath(key);
    return fs.readFile(targetPath);
  }

  async deleteObject(key: string): Promise<'DELETED' | 'ABSENT_ALREADY'> {
    const targetPath = this.resolveSafePath(key);
    try {
      await fs.unlink(targetPath);
      return 'DELETED';
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') {
        return 'ABSENT_ALREADY';
      }
      throw err;
    }
  }

  async statObject(key: string): Promise<{ exists: boolean; sizeBytes: number }> {
    const targetPath = this.resolveSafePath(key);
    try {
      const st = await fs.stat(targetPath);
      return { exists: true, sizeBytes: st.size };
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
        return { exists: false, sizeBytes: 0 };
      }
      throw err;
    }
  }
}

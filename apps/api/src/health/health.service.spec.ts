import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalStorageAdapter } from '../storage/local-storage.adapter.js';

describe('LocalStorageAdapter', () => {
  it('writes, reads, and cleans up a health probe file in the configured folder', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'attendpro-storage-'));
    try {
      const adapter = new LocalStorageAdapter(tempDir);
      expect(adapter.driverName()).toBe('local');
      const result = await adapter.checkHealth();
      expect(result.status).toBe('up');
      expect(result.latencyMs).not.toBeNull();
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});


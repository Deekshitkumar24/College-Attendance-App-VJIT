import { describe, expect, it } from 'vitest';
import { createDbClient } from './client.js';

describe('createDbClient', () => {
  it('throws a clear error when DATABASE_URL is missing', () => {
    const prev = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      expect(() => createDbClient('')).toThrow(/DATABASE_URL/);
    } finally {
      if (prev !== undefined) {
        process.env.DATABASE_URL = prev;
      }
    }
  });
});


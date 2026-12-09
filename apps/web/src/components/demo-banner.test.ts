import { describe, expect, it } from 'vitest';
import { shouldShowDemoBanner } from '@attendpro/domain';

describe('GUARD-03 demo banner policy', () => {
  it('hides banner in production regardless of seed flag', () => {
    expect(shouldShowDemoBanner('production', false)).toBe(false);
    expect(shouldShowDemoBanner('production', true)).toBe(false);
  });

  it('shows banner in development', () => {
    expect(shouldShowDemoBanner('development', true)).toBe(true);
  });
});


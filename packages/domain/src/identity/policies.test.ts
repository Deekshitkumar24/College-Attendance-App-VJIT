import { describe, expect, it } from 'vitest';
import {
  AUTH_POLICY,
  evaluateLockoutState,
  isTemporaryRoleValid,
  validatePasswordStrength,
} from './policies.js';

describe('M1 password, lockout, token TTL, and temporary assignment policies', () => {
  it('enforces >= 10 characters and rejects breached passwords', () => {
    expect(validatePasswordStrength('short123').valid).toBe(false);
    expect(validatePasswordStrength('password123').valid).toBe(false);
    expect(validatePasswordStrength('1234567890').valid).toBe(false);
    expect(validatePasswordStrength('qwerty12345').valid).toBe(false);
    expect(validatePasswordStrength('          ').valid).toBe(false);
    expect(validatePasswordStrength('VjitCampus!2026#Guard').valid).toBe(true);
  });

  it('locks account for 15 minutes on the 5th failed attempt within 15 minutes (AT-25)', () => {
    const base = new Date('2026-12-10T09:00:00Z');
    const step4 = evaluateLockoutState({
      now: new Date(base.getTime() + 5 * 60_000),
      previousFailedCount: 3,
      lastFailedAt: base,
    });
    expect(step4.shouldLock).toBe(false);
    expect(step4.nextFailedCount).toBe(4);

    const step5 = evaluateLockoutState({
      now: new Date(base.getTime() + 10 * 60_000),
      previousFailedCount: 4,
      lastFailedAt: base,
    });
    expect(step5.shouldLock).toBe(true);
    expect(step5.nextFailedCount).toBe(5);
    expect(step5.lockedUntil?.toISOString()).toBe('2026-12-10T09:25:00.000Z');

    // Window expired > 15m resets counter to 1
    const resetAfterWindow = evaluateLockoutState({
      now: new Date(base.getTime() + 16 * 60_000),
      previousFailedCount: 4,
      lastFailedAt: base,
    });
    expect(resetAfterWindow.shouldLock).toBe(false);
    expect(resetAfterWindow.nextFailedCount).toBe(1);
  });

  it('enforces temporary role assignment maximum of 180 days with a reason', () => {
    const start = new Date('2026-12-10T00:00:00Z');
    const okEnd = new Date(start.getTime() + 30 * 86_400_000);
    const maxEnd = new Date(start.getTime() + AUTH_POLICY.MAX_TEMP_ROLE_DAYS * 86_400_000);
    const overEnd = new Date(start.getTime() + 181 * 86_400_000);

    expect(isTemporaryRoleValid(start, okEnd, 'HOD leave cover').valid).toBe(true);
    expect(isTemporaryRoleValid(start, maxEnd, 'Semester delegate').valid).toBe(true);
    expect(isTemporaryRoleValid(start, overEnd, 'Too long').valid).toBe(false);
    expect(isTemporaryRoleValid(start, okEnd, '   ').valid).toBe(false);
  });
});

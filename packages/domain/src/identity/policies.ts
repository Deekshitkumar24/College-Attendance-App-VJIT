export const AUTH_POLICY = {
  MIN_PASSWORD_LENGTH: 10,
  MAX_PASSWORD_LENGTH: 128,
  ACTIVATION_TTL_HOURS: 72,
  RESET_TTL_MINUTES: 30,
  OTP_TTL_MINUTES: 10,
  OTP_MAX_ATTEMPTS: 5,
  LOCKOUT_THRESHOLD: 5,
  LOCKOUT_WINDOW_MINUTES: 15,
  LOCKOUT_DURATION_MINUTES: 15,
  DEFAULT_SESSION_IDLE_MINUTES: 20,
  SESSION_ABSOLUTE_HOURS: 12,
  DEFAULT_TEMP_ROLE_DAYS: 30,
  MAX_TEMP_ROLE_DAYS: 180,
  RECOVERY_CODE_COUNT: 10,
  PROPOSED_RATE_LIMIT_ACCOUNT_15M: 10,
  PROPOSED_RATE_LIMIT_IP_15M: 100,
} as const;

const BREACHED_PASSWORDS = new Set([
  'password123',
  'password1234',
  '1234567890',
  '123456789012',
  'qwerty12345',
  'admin123456',
  'letmein1234',
  'welcome1234',
  'college1234',
  'attendpro123',
  'changeme123',
  'iloveyou123',
  'abcdefghij',
]);

export interface ValidationOutcome {
  valid: boolean;
  reason?: string;
}

export function validatePasswordStrength(password: string): ValidationOutcome {
  if (typeof password !== 'string') {
    return { valid: false, reason: 'Password is required.' };
  }
  if (password.trim().length === 0) {
    return { valid: false, reason: 'Password cannot be blank spaces.' };
  }
  if (password.length < AUTH_POLICY.MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      reason: `Password must be at least ${AUTH_POLICY.MIN_PASSWORD_LENGTH} characters long.`,
    };
  }
  if (password.length > AUTH_POLICY.MAX_PASSWORD_LENGTH) {
    return {
      valid: false,
      reason: `Password cannot exceed ${AUTH_POLICY.MAX_PASSWORD_LENGTH} characters.`,
    };
  }
  if (BREACHED_PASSWORDS.has(password.toLowerCase())) {
    return {
      valid: false,
      reason: 'This password appears on the breached-password blocklist. Choose a unique passphrase.',
    };
  }
  return { valid: true };
}

export interface LockoutEvaluationInput {
  now: Date;
  previousFailedCount: number;
  lastFailedAt: Date | null;
}

export interface LockoutEvaluationResult {
  nextFailedCount: number;
  shouldLock: boolean;
  lockedUntil: Date | null;
}

export function evaluateLockoutState(input: LockoutEvaluationInput): LockoutEvaluationResult {
  const windowMs = AUTH_POLICY.LOCKOUT_WINDOW_MINUTES * 60_000;
  const withinWindow =
    input.lastFailedAt !== null && input.now.getTime() - input.lastFailedAt.getTime() <= windowMs;

  const nextFailedCount = withinWindow ? input.previousFailedCount + 1 : 1;
  const shouldLock = nextFailedCount >= AUTH_POLICY.LOCKOUT_THRESHOLD;

  return {
    nextFailedCount,
    shouldLock,
    lockedUntil: shouldLock
      ? new Date(input.now.getTime() + AUTH_POLICY.LOCKOUT_DURATION_MINUTES * 60_000)
      : null,
  };
}

export function isTemporaryRoleValid(
  validFrom: Date,
  validTo: Date | null,
  reason: string | null | undefined,
): ValidationOutcome {
  if (validTo === null) {
    return { valid: true };
  }
  if (validTo.getTime() <= validFrom.getTime()) {
    return { valid: false, reason: 'Expiry date must be after validFrom.' };
  }
  const maxMs = AUTH_POLICY.MAX_TEMP_ROLE_DAYS * 86_400_000;
  if (validTo.getTime() - validFrom.getTime() > maxMs) {
    return {
      valid: false,
      reason: `Temporary role assignments cannot exceed ${AUTH_POLICY.MAX_TEMP_ROLE_DAYS} days.`,
    };
  }
  if (!reason || reason.trim().length < 3) {
    return {
      valid: false,
      reason: 'Temporary role assignments require a clear reason (at least 3 characters).',
    };
  }
  return { valid: true };
}

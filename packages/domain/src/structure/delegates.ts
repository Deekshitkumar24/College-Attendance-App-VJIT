import type { Role } from '@attendpro/shared';
import type { Capability } from '../identity/permissions.js';

/**
 * Closed 9-capability allowlist for M2 overlay department delegates (M2-DEC-01).
 */
export const ALL_DELEGATE_CAPABILITIES = [
  'manage_programmes',
  'manage_sections',
  'manage_section_incharges',
  'manage_subjects_and_offerings',
  'manage_allocations',
  'manage_holidays',
  'manage_student_profile',
  'transfer_student',
  'view_structure',
] as const;

export type DelegateCapability = (typeof ALL_DELEGATE_CAPABILITIES)[number];

/**
 * Authoritative many-to-one mapping onto M1's 4 coarse permissions
 * (`ORG_TERM_WRITE`, `ORG_SECTION_WRITE`, `ROLE_ASSIGNMENT_WRITE`, `ORG_DEPARTMENT_READ`).
 * Note: `manage_section_incharges` requires BOTH live HOD permissions.
 */
export const DELEGATE_CAPABILITY_TO_M1_PERMISSIONS: Record<
  DelegateCapability,
  readonly Capability[]
> = {
  manage_programmes: ['ORG_TERM_WRITE'],
  manage_holidays: ['ORG_TERM_WRITE'],
  manage_sections: ['ORG_SECTION_WRITE'],
  manage_section_incharges: ['ROLE_ASSIGNMENT_WRITE', 'ORG_SECTION_WRITE'],
  manage_subjects_and_offerings: ['ORG_SECTION_WRITE'],
  manage_allocations: ['ORG_SECTION_WRITE'],
  manage_student_profile: ['ORG_SECTION_WRITE'],
  transfer_student: ['ORG_SECTION_WRITE'],
  view_structure: ['ORG_DEPARTMENT_READ'],
};

export const MAX_DELEGATE_INCLUSIVE_DAYS = 180;

const YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseUtcYmdToEpochDays(ymd: string): number {
  if (!YMD_REGEX.test(ymd)) {
    throw new RangeError(`Expected YYYY-MM-DD date string, received "${ymd}".`);
  }
  const [yStr, mStr, dStr] = ymd.split('-');
  const ms = Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr));
  const check = new Date(ms).toISOString().slice(0, 10);
  if (check !== ymd) {
    throw new RangeError(`Invalid calendar date "${ymd}".`);
  }
  return Math.floor(ms / 86_400_000);
}

/**
 * Checks inclusive [validFrom, validTo] date window against max 180 inclusive calendar days
 * (`validTo <= validFrom + 179` days difference).
 */
export function isDelegateGrantDurationValid(validFromYmd: string, validToYmd: string): boolean {
  try {
    const startDays = parseUtcYmdToEpochDays(validFromYmd);
    const endDays = parseUtcYmdToEpochDays(validToYmd);
    const diff = endDays - startDays;
    return diff >= 0 && diff <= MAX_DELEGATE_INCLUSIVE_DAYS - 1;
  } catch {
    return false;
  }
}

export interface DelegateGrantSnapshot {
  id: string;
  departmentId: string;
  userId: string;
  capabilities: readonly DelegateCapability[];
  validFrom: string; // YYYY-MM-DD inclusive
  validTo: string; // YYYY-MM-DD inclusive
  revokedAt: Date | null;
  expiryLoggedAt: Date | null;
}

export interface DelegateAuthorizationInput {
  callerUserId: string;
  callerActiveRole: Role;
  callerHasActiveDeptRole: boolean;
  hodHasLiveDeptAssignment: boolean;
  hodPermittedCapabilities: readonly Capability[];
  departmentId: string;
  grant: DelegateGrantSnapshot | null;
  requestedCapability: DelegateCapability;
  utcToday: string; // YYYY-MM-DD
}

export type DelegateAuthorizationReason =
  | 'ALLOWED'
  | 'INVALID_UNDERLYING_ROLE'
  | 'NO_GRANT'
  | 'DELEGATE_REVOKED'
  | 'DELEGATE_EXPIRED'
  | 'NOT_YET_VALID'
  | 'HOD_CEILING_EXCEEDED'
  | 'CAPABILITY_NOT_GRANTED';

export function evaluateDelegateAuthorization(input: DelegateAuthorizationInput): {
  allowed: boolean;
  reason: DelegateAuthorizationReason;
} {
  if (
    (input.callerActiveRole !== 'FACULTY' && input.callerActiveRole !== 'INCHARGE') ||
    !input.callerHasActiveDeptRole
  ) {
    return { allowed: false, reason: 'INVALID_UNDERLYING_ROLE' };
  }

  const grant = input.grant;
  if (!grant || grant.departmentId !== input.departmentId || grant.userId !== input.callerUserId) {
    return { allowed: false, reason: 'NO_GRANT' };
  }

  if (grant.revokedAt !== null) {
    return { allowed: false, reason: 'DELEGATE_REVOKED' };
  }

  if (input.utcToday > grant.validTo) {
    return { allowed: false, reason: 'DELEGATE_EXPIRED' };
  }

  if (input.utcToday < grant.validFrom) {
    return { allowed: false, reason: 'NOT_YET_VALID' };
  }

  if (!grant.capabilities.includes(input.requestedCapability)) {
    return { allowed: false, reason: 'CAPABILITY_NOT_GRANTED' };
  }

  if (!input.hodHasLiveDeptAssignment) {
    return { allowed: false, reason: 'HOD_CEILING_EXCEEDED' };
  }

  const requiredM1Caps = DELEGATE_CAPABILITY_TO_M1_PERMISSIONS[input.requestedCapability];
  const hasCeiling = requiredM1Caps.every((cap) => input.hodPermittedCapabilities.includes(cap));
  if (!hasCeiling) {
    return { allowed: false, reason: 'HOD_CEILING_EXCEEDED' };
  }

  return { allowed: true, reason: 'ALLOWED' };
}

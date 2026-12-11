import { describe, expect, it } from 'vitest';
import {
  ALL_DELEGATE_CAPABILITIES,
  DELEGATE_CAPABILITY_TO_M1_PERMISSIONS,
  MAX_DELEGATE_INCLUSIVE_DAYS,
  evaluateDelegateAuthorization,
  isDelegateGrantDurationValid,
} from './delegates.js';

describe('M2 Overlay Department Delegate Domain Logic', () => {
  it('maintains the closed 9-capability mapping onto M1 permissions with dual ceiling for manage_section_incharges', () => {
    expect(ALL_DELEGATE_CAPABILITIES).toHaveLength(9);
    const uniqueM1 = new Set(Object.values(DELEGATE_CAPABILITY_TO_M1_PERMISSIONS).flat());
    expect(uniqueM1.size).toBe(4);
    expect(DELEGATE_CAPABILITY_TO_M1_PERMISSIONS.manage_section_incharges).toEqual([
      'ROLE_ASSIGNMENT_WRITE',
      'ORG_SECTION_WRITE',
    ]);
  });

  it('enforces 180 inclusive calendar day boundary (valid_to <= valid_from + 179) (AT-M2-D01)', () => {
    expect(MAX_DELEGATE_INCLUSIVE_DAYS).toBe(180);
    expect(isDelegateGrantDurationValid('2026-07-01', '2026-12-27')).toBe(true); // 180 inclusive days
    expect(isDelegateGrantDurationValid('2026-07-01', '2026-12-28')).toBe(false); // 181 inclusive days
    expect(isDelegateGrantDurationValid('2026-07-05', '2026-07-01')).toBe(false); // inverted
  });

  it('checks exact capability, underlying role, UTC inclusive valid_to, and dual HOD ceiling (AT-M2-D02 / D03)', () => {
    const baseInput = {
      callerUserId: 'fac-1',
      callerActiveRole: 'FACULTY' as const,
      callerHasActiveDeptRole: true,
      hodHasLiveDeptAssignment: true,
      hodPermittedCapabilities: ['ROLE_ASSIGNMENT_WRITE', 'ORG_SECTION_WRITE', 'ORG_TERM_WRITE'] as const,
      departmentId: 'dept-cac',
      grant: {
        id: 'del-1',
        departmentId: 'dept-cac',
        userId: 'fac-1',
        capabilities: ['manage_sections', 'manage_section_incharges'] as const,
        validFrom: '2026-07-01',
        validTo: '2026-07-10',
        revokedAt: null,
        expiryLoggedAt: null,
      },
      requestedCapability: 'manage_sections' as const,
      utcToday: '2026-07-10',
    };

    expect(evaluateDelegateAuthorization(baseInput)).toEqual({ allowed: true, reason: 'ALLOWED' });
    expect(
      evaluateDelegateAuthorization({
        ...baseInput,
        requestedCapability: 'manage_allocations',
      }),
    ).toEqual({ allowed: false, reason: 'CAPABILITY_NOT_GRANTED' });

    expect(
      evaluateDelegateAuthorization({
        ...baseInput,
        requestedCapability: 'manage_section_incharges',
        hodPermittedCapabilities: ['ORG_SECTION_WRITE'],
      }),
    ).toEqual({ allowed: false, reason: 'HOD_CEILING_EXCEEDED' });

    expect(
      evaluateDelegateAuthorization({
        ...baseInput,
        utcToday: '2026-07-11',
      }),
    ).toEqual({ allowed: false, reason: 'DELEGATE_EXPIRED' });

    expect(
      evaluateDelegateAuthorization({
        ...baseInput,
        grant: { ...baseInput.grant, revokedAt: new Date('2026-07-05T10:00:00Z') },
      }),
    ).toEqual({ allowed: false, reason: 'DELEGATE_REVOKED' });
  });
});

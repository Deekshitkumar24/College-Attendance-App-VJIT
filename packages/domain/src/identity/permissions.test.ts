import { describe, expect, it } from 'vitest';
import type { Role } from '@attendpro/shared';
import {
  ALL_CAPABILITIES,
  ALL_ROLES,
  PERMISSION_MATRIX,
  evaluateAuthorization,
  getRoleHomePath,
  isMfaRequiredForRole,
  isSafeReturnPath,
} from './permissions.js';

describe('SRS section 5.5 generated permission matrix', () => {
  it('defines an explicit matrix entry for every capability and role', () => {
    for (const capability of ALL_CAPABILITIES) {
      for (const role of ALL_ROLES) {
        const entry = PERMISSION_MATRIX[capability]?.[role];
        expect(entry, `Missing matrix entry for ${capability} x ${role}`).toBeDefined();
      }
    }
  });

  it('generates positive and negative checks for every role across all SRS capabilities', () => {
    const deptA = '11111111-1111-4111-8111-111111111111';
    const deptB = '22222222-2222-4222-8222-222222222222';
    const userId = '33333333-3333-4333-8333-333333333333';

    for (const capability of ALL_CAPABILITIES) {
      for (const role of ALL_ROLES) {
        const expected = PERMISSION_MATRIX[capability][role];
        const scopeType =
          expected === 'DEPT'
            ? 'DEPARTMENT'
            : expected === 'OWN' || expected === 'SECTION' || expected === 'REQ'
              ? 'DEPARTMENT'
              : expected === 'SELF'
                ? 'SELF'
                : 'INSTITUTION';

        const sameScopeResult = evaluateAuthorization({
          authenticated: true,
          accountActive: true,
          mfaSatisfied: true,
          activeRole: role,
          capability,
          assignments: [
            {
              role,
              scopeType,
              scopeId: scopeType === 'DEPARTMENT' ? deptA : scopeType === 'SELF' ? userId : null,
              validFrom: new Date('2026-01-01T00:00:00Z'),
              validTo: null,
              revokedAt: null,
            },
          ],
          targetScope: {
            departmentId: deptA,
            ownerUserId: userId,
            guardianConsentGranted: role === 'GUARDIAN',
          },
        });

        if (expected === 'NONE') {
          expect(sameScopeResult.allowed, `${role} must NOT have ${capability}`).toBe(false);
        } else {
          expect(sameScopeResult.allowed, `${role} should be allowed ${capability} in own scope`).toBe(true);
        }

        if (expected === 'DEPT') {
          const crossDeptResult = evaluateAuthorization({
            authenticated: true,
            accountActive: true,
            mfaSatisfied: true,
            activeRole: role,
            capability,
            assignments: [
              {
                role,
                scopeType: 'DEPARTMENT',
                scopeId: deptA,
                validFrom: new Date('2026-01-01T00:00:00Z'),
                validTo: null,
                revokedAt: null,
              },
            ],
            targetScope: { departmentId: deptB },
          });
          expect(crossDeptResult.allowed, `${role} cross-dept ${capability} must deny`).toBe(false);
        }
      }
    }
  });

  it('denies access when MFA is required for privileged roles and not yet satisfied', () => {
    const privileged: Role[] = ['MAIN_ADMIN', 'PRINCIPAL', 'HOD', 'AUDITOR'];
    for (const role of privileged) {
      expect(isMfaRequiredForRole(role)).toBe(true);
      const res = evaluateAuthorization({
        authenticated: true,
        accountActive: true,
        mfaSatisfied: false,
        activeRole: role,
        capability: 'AUDIT_VIEW',
        assignments: [
          {
            role,
            scopeType: role === 'HOD' ? 'DEPARTMENT' : 'INSTITUTION',
            scopeId: role === 'HOD' ? '11111111-1111-4111-8111-111111111111' : null,
            validFrom: new Date('2026-01-01T00:00:00Z'),
            validTo: null,
            revokedAt: null,
          },
        ],
        targetScope: { departmentId: '11111111-1111-4111-8111-111111111111' },
      });
      expect(res.allowed).toBe(false);
      expect(res.reason).toBe('MFA_REQUIRED');
    }
  });

  it('denies guardian access without granted consent (AT-27 domain rule)', () => {
    const res = evaluateAuthorization({
      authenticated: true,
      accountActive: true,
      mfaSatisfied: true,
      activeRole: 'GUARDIAN',
      capability: 'VIEW_STUDENT_ANALYTICS',
      assignments: [
        {
          role: 'GUARDIAN',
          scopeType: 'SELF',
          scopeId: '33333333-3333-4333-8333-333333333333',
          validFrom: new Date('2026-01-01T00:00:00Z'),
          validTo: null,
          revokedAt: null,
        },
      ],
      targetScope: {
        ownerUserId: '44444444-4444-4444-8444-444444444444',
        guardianConsentGranted: false,
      },
    });
    expect(res.allowed).toBe(false);
    expect(res.reason).toBe('GUARDIAN_CONSENT_REQUIRED');
  });

  it('maps role home routes and blocks unsafe return URLs', () => {
    expect(getRoleHomePath('MAIN_ADMIN')).toBe('/admin');
    expect(getRoleHomePath('PRINCIPAL')).toBe('/principal');
    expect(getRoleHomePath('HOD')).toBe('/hod');
    expect(getRoleHomePath('INCHARGE')).toBe('/incharge');
    expect(getRoleHomePath('FACULTY')).toBe('/faculty');
    expect(getRoleHomePath('STUDENT')).toBe('/student');
    expect(getRoleHomePath('EXAM_CELL')).toBe('/exam');
    expect(getRoleHomePath('AUDITOR')).toBe('/audit');

    expect(isSafeReturnPath('/hod')).toBe(true);
    expect(isSafeReturnPath('/admin/users?page=2')).toBe(true);
    expect(isSafeReturnPath('https://evil.example')).toBe(false);
    expect(isSafeReturnPath('//evil.example')).toBe(false);
    expect(isSafeReturnPath('/\\evil')).toBe(false);
  });
});

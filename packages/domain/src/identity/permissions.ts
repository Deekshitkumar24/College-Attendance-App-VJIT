import type { Role, ScopeType } from '@attendpro/shared';

export const ALL_ROLES: readonly Role[] = [
  'MAIN_ADMIN',
  'PRINCIPAL',
  'HOD',
  'INCHARGE',
  'FACULTY',
  'STUDENT',
  'GUARDIAN',
  'AUDITOR',
  'EXAM_CELL',
];

export const ALL_CAPABILITIES = [
  'ORG_DEPARTMENT_WRITE',
  'ORG_DEPARTMENT_READ',
  'ORG_HOD_ASSIGN',
  'ORG_TERM_WRITE',
  'ORG_SECTION_WRITE',
  'USER_ACCOUNT_WRITE',
  'ROLE_ASSIGNMENT_WRITE',
  'IMPORT_STUDENTS',
  'IMPORT_FACULTY_SUBJECTS',
  'TIMETABLE_DRAFT',
  'TIMETABLE_PUBLISH',
  'REGISTER_MARK',
  'REGISTER_SUBMIT',
  'REGISTER_EDIT_WINDOW',
  'CORRECTION_REQUEST',
  'CORRECTION_APPROVE',
  'LEAVE_OD_APPROVE',
  'LEAVE_OD_APPLY',
  'VIEW_TRANSITIONS',
  'VIEW_DASHBOARD',
  'VIEW_STUDENT_ANALYTICS',
  'EXPORT_REPORTS',
  'NOTIFICATION_RECIPIENTS_WRITE',
  'AUDIT_VIEW',
  'INTEGRATION_MANAGE',
  'POLICY_SET',
  'ELIGIBILITY_LIST_GENERATE',
  'CONDONATION_APPROVE',
] as const;

export type Capability = (typeof ALL_CAPABILITIES)[number];

export type AccessLevel = 'FULL' | 'READ' | 'DEPT' | 'SECTION' | 'OWN' | 'REQ' | 'SELF' | 'NONE';

/**
 * Central declarative permission matrix implementing SRS Section 5.5 + Exam Cell role.
 * Every NestJS endpoint guard and generated permission test reads from this single source.
 */
export const PERMISSION_MATRIX: Record<Capability, Record<Role, AccessLevel>> = {
  ORG_DEPARTMENT_WRITE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'NONE',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  ORG_DEPARTMENT_READ: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'READ',
    HOD: 'DEPT',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'READ',
    EXAM_CELL: 'NONE',
  },
  ORG_HOD_ASSIGN: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'NONE',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  ORG_TERM_WRITE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  ORG_SECTION_WRITE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  USER_ACCOUNT_WRITE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  ROLE_ASSIGNMENT_WRITE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  IMPORT_STUDENTS: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  IMPORT_FACULTY_SUBJECTS: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  TIMETABLE_DRAFT: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  TIMETABLE_PUBLISH: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'REQ',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  REGISTER_MARK: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'OWN',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  REGISTER_SUBMIT: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'OWN',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  REGISTER_EDIT_WINDOW: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'OWN',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  CORRECTION_REQUEST: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'OWN',
    STUDENT: 'OWN',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  CORRECTION_APPROVE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  LEAVE_OD_APPROVE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  LEAVE_OD_APPLY: {
    MAIN_ADMIN: 'NONE',
    PRINCIPAL: 'NONE',
    HOD: 'NONE',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'OWN',
    GUARDIAN: 'REQ',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  VIEW_TRANSITIONS: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'READ',
    HOD: 'DEPT',
    INCHARGE: 'OWN',
    FACULTY: 'OWN',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'READ',
    EXAM_CELL: 'NONE',
  },
  VIEW_DASHBOARD: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'READ',
    HOD: 'DEPT',
    INCHARGE: 'SECTION',
    FACULTY: 'OWN',
    STUDENT: 'OWN',
    GUARDIAN: 'OWN',
    AUDITOR: 'READ',
    EXAM_CELL: 'READ',
  },
  VIEW_STUDENT_ANALYTICS: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'READ',
    HOD: 'DEPT',
    INCHARGE: 'SECTION',
    FACULTY: 'OWN',
    STUDENT: 'OWN',
    GUARDIAN: 'OWN',
    AUDITOR: 'READ',
    EXAM_CELL: 'READ',
  },
  EXPORT_REPORTS: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'READ',
    HOD: 'DEPT',
    INCHARGE: 'SECTION',
    FACULTY: 'OWN',
    STUDENT: 'OWN',
    GUARDIAN: 'OWN',
    AUDITOR: 'READ',
    EXAM_CELL: 'READ',
  },
  NOTIFICATION_RECIPIENTS_WRITE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'OWN',
    GUARDIAN: 'OWN',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  AUDIT_VIEW: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'READ',
    HOD: 'DEPT',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'READ',
    EXAM_CELL: 'NONE',
  },
  INTEGRATION_MANAGE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'NONE',
    HOD: 'NONE',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  POLICY_SET: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'REQ',
    HOD: 'NONE',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'NONE',
  },
  ELIGIBILITY_LIST_GENERATE: {
    MAIN_ADMIN: 'FULL',
    PRINCIPAL: 'READ',
    HOD: 'DEPT',
    INCHARGE: 'NONE',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'READ',
    EXAM_CELL: 'FULL',
  },
  CONDONATION_APPROVE: {
    MAIN_ADMIN: 'NONE',
    PRINCIPAL: 'NONE',
    HOD: 'DEPT',
    INCHARGE: 'REQ',
    FACULTY: 'NONE',
    STUDENT: 'NONE',
    GUARDIAN: 'NONE',
    AUDITOR: 'NONE',
    EXAM_CELL: 'FULL',
  },
};

export interface RoleAssignmentRecord {
  role: Role;
  scopeType: ScopeType;
  scopeId: string | null;
  validFrom: Date;
  validTo: Date | null;
  revokedAt: Date | null;
}

export interface TargetScopeContext {
  departmentId?: string | null;
  sectionId?: string | null;
  subjectOfferingId?: string | null;
  ownerUserId?: string | null;
  guardianConsentGranted?: boolean;
}

export interface AuthorizationInput {
  authenticated: boolean;
  accountActive: boolean;
  mfaSatisfied: boolean;
  activeRole: Role | null;
  capability: Capability;
  assignments: readonly RoleAssignmentRecord[];
  targetScope?: TargetScopeContext;
  now?: Date;
}

export interface AuthorizationResult {
  allowed: boolean;
  accessLevel: AccessLevel;
  reason:
    | 'ALLOWED'
    | 'UNAUTHENTICATED'
    | 'ACCOUNT_INACTIVE'
    | 'MFA_REQUIRED'
    | 'ROLE_NOT_ASSIGNED'
    | 'PERMISSION_DENIED'
    | 'GUARDIAN_CONSENT_REQUIRED'
    | 'SCOPE_MISMATCH';
}

export function isMfaRequiredForRole(role: Role): boolean {
  return role === 'MAIN_ADMIN' || role === 'PRINCIPAL' || role === 'HOD' || role === 'AUDITOR';
}

export function getRoleHomePath(role: Role): string {
  switch (role) {
    case 'MAIN_ADMIN':
      return '/admin';
    case 'PRINCIPAL':
      return '/principal';
    case 'HOD':
      return '/hod';
    case 'INCHARGE':
      return '/incharge';
    case 'FACULTY':
      return '/faculty';
    case 'STUDENT':
      return '/student';
    case 'EXAM_CELL':
      return '/exam';
    case 'AUDITOR':
      return '/audit';
    case 'GUARDIAN':
      return '/login';
  }
}

export function isSafeReturnPath(nextPath: string | null | undefined): nextPath is string {
  if (!nextPath || typeof nextPath !== 'string') {
    return false;
  }
  const trimmed = nextPath.trim();
  if (!trimmed.startsWith('/')) {
    return false;
  }
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || trimmed.includes('://')) {
    return false;
  }
  return true;
}

export function isAssignmentActive(assignment: RoleAssignmentRecord, now: Date): boolean {
  if (assignment.revokedAt !== null) {
    return false;
  }
  if (assignment.validFrom.getTime() > now.getTime()) {
    return false;
  }
  if (assignment.validTo !== null && assignment.validTo.getTime() <= now.getTime()) {
    return false;
  }
  return true;
}

export function evaluateAuthorization(input: AuthorizationInput): AuthorizationResult {
  if (!input.authenticated || !input.activeRole) {
    return { allowed: false, accessLevel: 'NONE', reason: 'UNAUTHENTICATED' };
  }
  if (!input.accountActive) {
    return { allowed: false, accessLevel: 'NONE', reason: 'ACCOUNT_INACTIVE' };
  }
  if (isMfaRequiredForRole(input.activeRole) && !input.mfaSatisfied) {
    return { allowed: false, accessLevel: 'NONE', reason: 'MFA_REQUIRED' };
  }

  const now = input.now ?? new Date();
  const activeAssignments = input.assignments.filter(
    (a) => a.role === input.activeRole && isAssignmentActive(a, now),
  );
  if (activeAssignments.length === 0) {
    return { allowed: false, accessLevel: 'NONE', reason: 'ROLE_NOT_ASSIGNED' };
  }

  const accessLevel = PERMISSION_MATRIX[input.capability][input.activeRole];
  if (accessLevel === 'NONE') {
    return { allowed: false, accessLevel, reason: 'PERMISSION_DENIED' };
  }

  if (input.activeRole === 'GUARDIAN' && input.targetScope?.guardianConsentGranted !== true) {
    return { allowed: false, accessLevel: 'NONE', reason: 'GUARDIAN_CONSENT_REQUIRED' };
  }

  const target = input.targetScope;
  if (!target) {
    return { allowed: true, accessLevel, reason: 'ALLOWED' };
  }

  if (activeAssignments.some((a) => a.scopeType === 'INSTITUTION')) {
    return { allowed: true, accessLevel, reason: 'ALLOWED' };
  }

  const matched = activeAssignments.some((assignment) => {
    switch (assignment.scopeType) {
      case 'INSTITUTION':
        return true;
      case 'DEPARTMENT':
        return Boolean(target.departmentId && assignment.scopeId === target.departmentId);
      case 'SECTION':
        return Boolean(
          (target.sectionId && assignment.scopeId === target.sectionId) ||
            (target.departmentId && assignment.scopeId === target.departmentId),
        );
      case 'SUBJECT_OFFERING':
        return Boolean(
          target.subjectOfferingId && assignment.scopeId === target.subjectOfferingId,
        );
      case 'SELF':
        return Boolean(target.ownerUserId && assignment.scopeId === target.ownerUserId);
    }
  });

  return matched
    ? { allowed: true, accessLevel, reason: 'ALLOWED' }
    : { allowed: false, accessLevel: 'NONE', reason: 'SCOPE_MISMATCH' };
}

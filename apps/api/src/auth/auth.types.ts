import type { Role } from '@attendpro/db';
import type { RoleAssignmentRecord } from '@attendpro/domain';

export const SESSION_COOKIE_NAME = 'attendpro_sid';
export const CSRF_COOKIE_NAME = 'attendpro_csrf';

export interface AuthContext {
  sessionId: string;
  userId: string;
  institutionalId: string;
  fullName: string;
  email: string | null;
  activeRole: Role;
  mfaEnabled: boolean;
  mfaVerifiedAt: Date | null;
  mfaSatisfied: boolean;
  assignments: RoleAssignmentRecord[];
  availableRoles: Role[];
}

declare module 'express' {
  interface Request {
    auth?: AuthContext;
  }
}

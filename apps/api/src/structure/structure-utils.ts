import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Role } from '@attendpro/db';
import { ZodType } from 'zod';
import { logSafe } from '../common/safe-logger.js';

export const NON_EXAM_AUTHENTICATED_ROLES: ReadonlySet<Role> = new Set<Role>([
  'MAIN_ADMIN',
  'PRINCIPAL',
  'AUDITOR',
  'HOD',
  'INCHARGE',
  'FACULTY',
  'STUDENT',
]);

export function assertNonExamCaller(activeRole: Role): void {
  if (!NON_EXAM_AUTHENTICATED_ROLES.has(activeRole)) {
    throw new ForbiddenException({
      code: 'PERMISSION_DENIED',
      message: 'EXAM_CELL and unapproved roles do not have access to structure resources.',
    });
  }
}

export function parseStructureBody<T>(schema: ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new UnprocessableEntityException({
      code: 'VALIDATION_ERROR',
      message: result.error.issues
        .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
        .join('; '),
    });
  }
  return result.data;
}

const PRISMA_TO_PG_CODE: Record<string, string> = {
  P2002: '23505',
  P2003: '23503',
  P2004: '23514',
};

export function extractPgCode(error: unknown, depth = 0): string | null {
  if (!error || typeof error !== 'object' || depth > 6) {
    return null;
  }
  const e = error as Record<string, unknown>;
  for (const key of ['originalCode', 'code'] as const) {
    const val = e[key];
    if (typeof val === 'string') {
      if (val in PRISMA_TO_PG_CODE) {
        return PRISMA_TO_PG_CODE[val]!;
      }
      if (!/^P\d{4}$/.test(val) && /^[0-9A-Z]{5}$/.test(val)) {
        return val;
      }
    }
  }
  for (const nestedKey of ['cause', 'meta', 'driverAdapterError'] as const) {
    const nested = e[nestedKey];
    if (nested && typeof nested === 'object') {
      const found = extractPgCode(nested, depth + 1);
      if (found) {
        return found;
      }
    }
  }
  if (typeof e['message'] === 'string') {
    const match = /(?:Database error|Raw query failed)\. Code: `([0-9A-Z]{5})`/.exec(e['message']);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export function rethrowPgStructureError(error: unknown, fallbackMessage = 'Operation failed.'): never {
  const pgCode = extractPgCode(error);
  const rawMessage = error instanceof Error ? error.message : fallbackMessage;
  if (pgCode === '23505' || pgCode === '23P01') {
    throw new ConflictException({
      code: pgCode === '23P01' ? 'DATE_OVERLAP_CONFLICT' : 'UNIQUE_CONFLICT',
      message: rawMessage,
    });
  }
  if (pgCode === '23514' || pgCode === '23503') {
    throw new UnprocessableEntityException({
      code: pgCode === '23503' ? 'FOREIGN_KEY_VIOLATION' : 'CONSTRAINT_VIOLATION',
      message: rawMessage,
    });
  }
  if (pgCode === '42501') {
    throw new ForbiddenException({
      code: 'PERMISSION_DENIED',
      message: 'You do not have permission to perform this action.',
    });
  }
  if (
    error instanceof ConflictException ||
    error instanceof ForbiddenException ||
    error instanceof NotFoundException ||
    error instanceof UnprocessableEntityException
  ) {
    throw error;
  }
  logSafe('error', 'structure.unexpected_db_error', {
    pgCode,
    message: rawMessage,
  });
  throw error;
}

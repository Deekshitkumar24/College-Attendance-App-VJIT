import {
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
  NotImplementedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { extractPgCode } from '../structure/structure-utils.js';
import { WorkbookSecurityError } from './workbook.security.js';
import { XlsConverterUnavailableError } from './xls-converter.port.js';

export class RollbackConflictAbortSentinel extends Error {
  constructor(
    readonly conflictFingerprint: string,
    readonly conflicts: unknown[],
    readonly scopeDepartmentId: string | null,
  ) {
    super('ROLLBACK_CONFLICT_ABORT_SENTINEL');
    this.name = 'RollbackConflictAbortSentinel';
  }
}

export function rethrowImportError(err: unknown): never {
  if (
    err instanceof ForbiddenException ||
    err instanceof NotFoundException ||
    err instanceof ConflictException ||
    err instanceof UnprocessableEntityException ||
    err instanceof NotImplementedException ||
    err instanceof InternalServerErrorException
  ) {
    throw err;
  }

  if (err instanceof XlsConverterUnavailableError) {
    throw new NotImplementedException({
      code: 'XLS_CONVERTER_UNAVAILABLE',
      message: err.message,
    });
  }

  if (err instanceof WorkbookSecurityError) {
    throw new UnprocessableEntityException({
      code: err.code,
      message: err.message,
    });
  }

  const pgErr = err as { code?: string; message?: string; meta?: { code?: string; message?: string } };
  const sqlState = extractPgCode(err) || pgErr?.code || pgErr?.meta?.code;
  const msg = pgErr?.meta?.message || pgErr?.message || 'Import operation failed.';

  if (sqlState === '42501') {
    throw new ForbiddenException({
      code: 'PERMISSION_DENIED',
      message: msg,
    });
  }
  if (sqlState === 'P0002' || sqlState === 'P2025') {
    throw new NotFoundException({
      code: 'IMPORT_JOB_NOT_FOUND',
      message: 'Import job or referenced record not found.',
    });
  }
  if (sqlState === '23505' || sqlState === '23P01') {
    throw new ConflictException({
      code: 'IMPORT_CONFLICT',
      message: msg,
    });
  }
  if (sqlState === '23514' || sqlState === '23503') {
    throw new UnprocessableEntityException({
      code: 'IMPORT_CONSTRAINT_VIOLATION',
      message: msg,
    });
  }

  throw err instanceof Error ? err : new InternalServerErrorException(msg);
}

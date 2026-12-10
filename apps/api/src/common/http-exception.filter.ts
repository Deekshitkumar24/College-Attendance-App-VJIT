import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { logSafe } from './safe-logger.js';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const correlationId = req.correlationId || 'unknown';
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'An unexpected error occurred. Please retry or contact support.';
    let details: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (body && typeof body === 'object') {
        const record = body as Record<string, unknown>;
        if (typeof record['code'] === 'string') {
          code = record['code'];
        }
        if (typeof record['message'] === 'string') {
          message = record['message'];
        } else if (Array.isArray(record['message'])) {
          message = record['message'].join('; ');
        }
        if (record['details'] !== undefined) {
          details = record['details'];
        }
      }
      if (code === 'INTERNAL_ERROR') {
        code = status === 401 ? 'UNAUTHORIZED' : status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : status === 429 ? 'RATE_LIMITED' : 'BAD_REQUEST';
      }
    } else {
      const errMsg = exception instanceof Error ? exception.message : String(exception);
      logSafe('error', 'api.unhandled_exception', {
        correlationId,
        path: req.path,
        method: req.method,
        error: errMsg,
      });
    }

    res.status(status).json({
      statusCode: status,
      code,
      message,
      correlationId,
      ...(details !== undefined ? { details } : {}),
    });
  }
}

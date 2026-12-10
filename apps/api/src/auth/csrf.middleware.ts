import type { NextFunction, Request, Response } from 'express';
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from './auth.types.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function getAllowedOrigins(): Set<string> {
  const origin = process.env.APP_WEB_ORIGIN || process.env.WEB_ORIGIN || 'http://localhost:3000';
  return new Set(
    origin
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function csrfProtectionMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const originHeader = req.header('origin');
  if (originHeader) {
    const allowed = getAllowedOrigins();
    if (!allowed.has(originHeader)) {
      res.status(403).json({
        statusCode: 403,
        code: 'CSRF_ORIGIN_MISMATCH',
        message: 'Request origin is not permitted.',
        correlationId: req.correlationId || 'unknown',
      });
      return;
    }
  }

  const cookies = (req.cookies || {}) as Record<string, string | undefined>;
  const hasSessionCookie = Boolean(cookies[SESSION_COOKIE_NAME]);
  if (hasSessionCookie) {
    const csrfCookie = cookies[CSRF_COOKIE_NAME];
    const csrfHeader = req.header('x-csrf-token');
    if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
      res.status(403).json({
        statusCode: 403,
        code: 'CSRF_TOKEN_INVALID',
        message: 'Invalid or missing CSRF verification token.',
        correlationId: req.correlationId || 'unknown',
      });
      return;
    }
  }

  next();
}

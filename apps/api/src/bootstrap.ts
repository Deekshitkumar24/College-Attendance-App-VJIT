import { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { csrfProtectionMiddleware } from './auth/csrf.middleware.js';
import { correlationIdMiddleware } from './common/correlation.middleware.js';

export function configureApiApp(app: INestApplication): void {
  app.setGlobalPrefix('api/v1');

  const allowedOrigin = (
    process.env.APP_WEB_ORIGIN ||
    process.env.WEB_ORIGIN ||
    'http://localhost:3000'
  ).replace(/\/$/, '');

  app.enableCors({
    origin: [allowedOrigin],
    credentials: true,
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Request-Id'],
  });

  app.use(cookieParser());
  app.use(correlationIdMiddleware);
  app.use(csrfProtectionMiddleware);

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
}

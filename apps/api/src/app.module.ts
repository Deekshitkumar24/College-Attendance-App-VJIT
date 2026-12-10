import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AuditController } from './audit/audit.controller.js';
import { AuditService } from './audit/audit.service.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthService } from './auth/auth.service.js';
import { PermissionGuard } from './auth/permission.guard.js';
import { ApiExceptionFilter } from './common/http-exception.filter.js';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { MailService } from './notifications/mail.service.js';
import { DatabaseModule } from './prisma/database.module.js';
import { RateLimitService } from './redis/rate-limit.service.js';
import { CryptoService } from './security/crypto.service.js';
import { LocalStorageAdapter } from './storage/local-storage.adapter.js';
import { STORAGE_PORT } from './storage/storage.port.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [HealthController, AuthController, UsersController, AuditController],
  providers: [
    HealthService,
    CryptoService,
    RateLimitService,
    MailService,
    AuditService,
    AuthService,
    UsersService,
    {
      provide: STORAGE_PORT,
      useFactory: () => new LocalStorageAdapter(),
    },
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: PermissionGuard,
    },
    {
      provide: APP_FILTER,
      useClass: ApiExceptionFilter,
    },
  ],
})
export class AppModule {}


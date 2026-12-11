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
import { ImportsController } from './imports/imports.controller.js';
import { ImportsProcessorService } from './imports/imports.processor.js';
import { ImportsQueueService } from './imports/imports.queue.js';
import { ImportsService } from './imports/imports.service.js';
import {
  MALWARE_SCANNER_PORT,
  createConfiguredMalwareScanner,
} from './imports/malware-scanner.port.js';
import {
  LibreOfficeXlsConverterAdapter,
  XLS_CONVERTER_PORT,
} from './imports/xls-converter.port.js';
import { MailService } from './notifications/mail.service.js';
import { DatabaseModule } from './prisma/database.module.js';
import { RateLimitService } from './redis/rate-limit.service.js';
import { CryptoService } from './security/crypto.service.js';
import { LocalStorageAdapter } from './storage/local-storage.adapter.js';
import { STORAGE_PORT } from './storage/storage.port.js';
import { AcademicsController } from './structure/academics.controller.js';
import { AcademicsService } from './structure/academics.service.js';
import { DelegateAccessService } from './structure/delegate-access.service.js';
import { DepartmentsController } from './structure/departments.controller.js';
import { DepartmentsService } from './structure/departments.service.js';
import { InstitutionController } from './structure/institution.controller.js';
import { InstitutionService } from './structure/institution.service.js';
import { StudentsController } from './structure/students.controller.js';
import { StudentsService } from './structure/students.service.js';
import { UsersController } from './users/users.controller.js';
import { UsersService } from './users/users.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [
    HealthController,
    AuthController,
    UsersController,
    AuditController,
    InstitutionController,
    DepartmentsController,
    AcademicsController,
    StudentsController,
    ImportsController,
  ],
  providers: [
    HealthService,
    CryptoService,
    RateLimitService,
    MailService,
    AuditService,
    AuthService,
    UsersService,
    DelegateAccessService,
    InstitutionService,
    DepartmentsService,
    AcademicsService,
    StudentsService,
    ImportsQueueService,
    ImportsProcessorService,
    ImportsService,
    {
      provide: STORAGE_PORT,
      useFactory: () => new LocalStorageAdapter(),
    },
    {
      provide: MALWARE_SCANNER_PORT,
      useFactory: () => createConfiguredMalwareScanner(),
    },
    {
      provide: XLS_CONVERTER_PORT,
      useFactory: () => new LibreOfficeXlsConverterAdapter(),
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


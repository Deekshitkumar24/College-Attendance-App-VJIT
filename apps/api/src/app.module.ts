import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { LocalStorageAdapter } from './storage/local-storage.adapter.js';
import { STORAGE_PORT } from './storage/storage.port.js';

@Module({
  controllers: [HealthController],
  providers: [
    HealthService,
    {
      provide: STORAGE_PORT,
      useFactory: () => new LocalStorageAdapter(),
    },
  ],
})
export class AppModule {}


import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { configureApiApp } from './bootstrap.js';

function loadWorkspaceEnv(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '..', '..', '.env'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      break;
    }
  }
}

async function bootstrap(): Promise<void> {
  loadWorkspaceEnv();

  const app = await NestFactory.create(AppModule);
  configureApiApp(app);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('AttendPro API')
    .setDescription('AttendPro M1 Identity, RBAC, Security & Audit API')
    .setVersion('0.1.0')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.PORT_API || '3001');
  await app.listen(port);
  console.log(`[api] Listening on http://localhost:${port}/api/v1/health`);
}

void bootstrap();


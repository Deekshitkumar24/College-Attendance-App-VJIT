import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HealthResponseSchema } from '@attendpro/shared';
import { AppModule } from '../src/app.module.js';

describe('API Health Integration (attendpro_test)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('GET /api/v1/health returns 200 with real PostgreSQL and local storage status', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/health');
    expect(res.status).toBe(200);

    const parsed = HealthResponseSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    if (!parsed.success) {
      return;
    }

    expect(parsed.data.service).toBe('attendpro-api');
    expect(parsed.data.dependencies.database.status).toBe('up');
    expect(parsed.data.dependencies.storage.status).toBe('up');
    expect(['up', 'down']).toContain(parsed.data.dependencies.redis.status);
    expect(['up', 'down']).toContain(parsed.data.dependencies.mailpit.status);
  });
});


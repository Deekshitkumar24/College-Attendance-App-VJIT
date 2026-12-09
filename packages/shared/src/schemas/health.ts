import { z } from 'zod';

export const DependencyStateSchema = z.enum(['up', 'down']);
export type DependencyState = z.infer<typeof DependencyStateSchema>;

export const DependencyHealthSchema = z.object({
  status: DependencyStateSchema,
  latencyMs: z.number().nonnegative().nullable(),
  detail: z.string(),
});
export type DependencyHealth = z.infer<typeof DependencyHealthSchema>;

export const OverallHealthStateSchema = z.enum(['ok', 'degraded', 'down']);
export type OverallHealthState = z.infer<typeof OverallHealthStateSchema>;

export const HealthResponseSchema = z.object({
  service: z.string(),
  status: OverallHealthStateSchema,
  environment: z.string(),
  demoSeedLoaded: z.boolean(),
  timestamp: z.string(),
  dependencies: z.object({
    database: DependencyHealthSchema,
    redis: DependencyHealthSchema,
    mailpit: DependencyHealthSchema,
    storage: DependencyHealthSchema,
  }),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const WorkerHealthResponseSchema = z.object({
  service: z.literal('attendpro-worker'),
  status: OverallHealthStateSchema,
  environment: z.string(),
  timestamp: z.string(),
  dependencies: z.object({
    redis: DependencyHealthSchema,
    database: DependencyHealthSchema,
  }),
});
export type WorkerHealthResponse = z.infer<typeof WorkerHealthResponseSchema>;


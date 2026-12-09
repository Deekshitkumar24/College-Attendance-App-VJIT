import type { DependencyHealth } from '@attendpro/shared';

export const STORAGE_PORT = Symbol('STORAGE_PORT');

export interface StoragePort {
  driverName(): string;
  checkHealth(): Promise<DependencyHealth>;
}


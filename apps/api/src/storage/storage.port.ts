import type { DependencyHealth } from '@attendpro/shared';

export interface StoredObjectMeta {
  key: string;
  sha256: string;
  sizeBytes: number;
}

export interface StoragePort {
  driverName(): string;
  checkHealth(): Promise<DependencyHealth>;
  putObject(key: string, data: Buffer): Promise<StoredObjectMeta>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<'DELETED' | 'ABSENT_ALREADY'>;
  statObject(key: string): Promise<{ exists: boolean; sizeBytes: number }>;
}

export const STORAGE_PORT = Symbol('STORAGE_PORT');

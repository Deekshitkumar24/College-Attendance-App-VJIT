import { Injectable, OnModuleDestroy } from '@nestjs/common';
import {
  createDbClient,
  withRlsContext,
  type DbClientHandle,
  type Prisma,
  type PrismaClient,
  type RlsContext,
} from '@attendpro/db';

@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly prisma: PrismaClient;
  readonly pool: DbClientHandle['pool'];
  private readonly disconnectClient: () => Promise<void>;

  constructor() {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error('DATABASE_URL is required (must connect as attendpro_app NOBYPASSRLS).');
    }
    const handle = createDbClient(databaseUrl);
    this.prisma = handle.prisma;
    this.pool = handle.pool;
    this.disconnectClient = handle.disconnect;
  }

  async withRls<T>(ctx: RlsContext, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return withRlsContext(this.prisma, ctx, fn);
  }

  async onModuleDestroy(): Promise<void> {
    await this.disconnectClient();
  }
}

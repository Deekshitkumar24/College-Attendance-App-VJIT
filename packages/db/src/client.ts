import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';

export interface DbClientHandle {
  prisma: PrismaClient;
  pool: Pool;
  disconnect: () => Promise<void>;
}

export function createDbClient(connectionString?: string): DbClientHandle {
  const url = connectionString ?? process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is required to initialize the database client.');
  }

  const pool = new Pool({
    connectionString: url,
    options: '-c timezone=UTC',
    max: 10,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 10000,
  });

  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  return {
    prisma,
    pool,
    disconnect: async () => {
      await prisma.$disconnect();
      await pool.end();
    },
  };
}


import 'dotenv/config';
import { createDbClient } from '@attendpro/db';

async function main() {
  const appEnv = (process.env.APP_ENV || process.env.NODE_ENV || 'development').toLowerCase();
  if (appEnv === 'production') {
    throw new Error('Refusing to run dev seed in production (GUARD-03).');
  }

  const db = createDbClient(process.env.DATABASE_URL);
  try {
    const now = new Date().toISOString();
    await db.prisma.systemMetadata.upsert({
      where: { key: 'demo_seed_status' },
      update: {
        valueJson: {
          loaded: true,
          profile: 'm0-bootstrap',
          seededAt: now,
          syntheticOnly: true,
        },
      },
      create: {
        key: 'demo_seed_status',
        valueJson: {
          loaded: true,
          profile: 'm0-bootstrap',
          seededAt: now,
          syntheticOnly: true,
        },
      },
    });

    console.log(`[db:seed:dev] Seeded system_metadata.demo_seed_status at ${now} (synthetic M0 bootstrap).`);
  } finally {
    await db.disconnect();
  }
}

main().catch((error) => {
  console.error('[db:seed:dev] Failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});


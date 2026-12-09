import type { Prisma, PrismaClient, Role } from '@prisma/client';

export interface RlsContext {
  userId: string;
  activeRole: Role;
}

/**
 * Executes database work inside a transaction with PostgreSQL transaction-local
 * GUC identity bindings (`is_local = true`).
 *
 * Security boundary (`docs/M1_SCHEMA_DESIGN.md`):
 * PostgreSQL does not independently cryptographically authenticate `app.user_id` or
 * `app.active_role`; `withRlsContext` must only be called after server-side session
 * verification (`AuthGuard`). Setting `is_local = true` guarantees PostgreSQL resets
 * the context at COMMIT or ROLLBACK before returning the socket to the pool.
 */
export async function withRlsContext<T>(
  prisma: PrismaClient,
  ctx: RlsContext,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      SELECT
        pg_catalog.set_config('app.user_id', ${ctx.userId}, true),
        pg_catalog.set_config('app.active_role', ${ctx.activeRole}, true)
    `;
    return fn(tx);
  });
}

import crypto from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Prisma, Role } from '@attendpro/db';
import { redactLogFields } from '@attendpro/shared';
import { PrismaService } from '../prisma/prisma.service.js';

export interface RecordAuditInput {
  actorId?: string | null;
  actorRole?: Role | null;
  entityType: string;
  entityId: string;
  scopeDepartmentId?: string | null;
  action: string;
  oldJson?: Record<string, unknown> | null;
  newJson?: Record<string, unknown> | null;
  reason?: string | null;
  correlationId?: string;
}

@Injectable()
export class AuditService {
  constructor(private readonly db: PrismaService) {}

  async recordInTx(tx: Prisma.TransactionClient, input: RecordAuditInput): Promise<void> {
    const cleanOld = input.oldJson
      ? (redactLogFields(input.oldJson) as Prisma.InputJsonValue)
      : undefined;
    const cleanNew = input.newJson
      ? (redactLogFields(input.newJson) as Prisma.InputJsonValue)
      : undefined;

    await tx.auditEvent.create({
      data: {
        actorId: input.actorId ?? null,
        actorRole: input.actorRole ?? null,
        entityType: input.entityType,
        entityId: input.entityId,
        scopeDepartmentId: input.scopeDepartmentId ?? null,
        action: input.action,
        ...(cleanOld !== undefined ? { oldJson: cleanOld } : {}),
        ...(cleanNew !== undefined ? { newJson: cleanNew } : {}),
        reason: input.reason ?? null,
        correlationId: input.correlationId || crypto.randomUUID(),
      },
    });
  }

  async recordSystemEvent(input: RecordAuditInput): Promise<void> {
    const cleanOld = input.oldJson ? redactLogFields(input.oldJson) : null;
    const cleanNew = input.newJson ? redactLogFields(input.newJson) : null;

    await this.db.pool.query(
      `INSERT INTO public.audit_events (
        actor_id,
        actor_role,
        entity_type,
        entity_id,
        scope_department_id,
        action,
        old_json,
        new_json,
        reason,
        correlation_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)`,
      [
        null,
        null,
        input.entityType,
        input.entityId,
        input.scopeDepartmentId ?? null,
        input.action,
        cleanOld ? JSON.stringify(cleanOld) : null,
        cleanNew ? JSON.stringify(cleanNew) : null,
        input.reason ?? null,
        input.correlationId || crypto.randomUUID(),
      ],
    );
  }
}

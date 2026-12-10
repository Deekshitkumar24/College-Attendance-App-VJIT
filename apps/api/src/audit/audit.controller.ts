import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { AuditEventQuerySchema } from '@attendpro/shared';
import type { Request, Response } from 'express';
import { RequireCapability } from '../auth/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';

function sanitizeCsvCell(raw: string): string {
  const str = String(raw ?? '');
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

@Controller('audit-events')
export class AuditController {
  constructor(private readonly db: PrismaService) {}

  @RequireCapability('AUDIT_VIEW')
  @Get()
  async list(@Query() rawQuery: unknown, @Req() req: Request) {
    const parsed = AuditEventQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: parsed.error.issues.map((i) => i.message).join('; '),
      });
    }

    const q = parsed.data;
    const limit = q.limit ?? 50;
    const auth = req.auth!;

    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const where = {
        ...(q.action ? { action: q.action } : {}),
        ...(q.entityType ? { entityType: q.entityType } : {}),
        ...(q.actorId ? { actorId: q.actorId } : {}),
        ...(q.departmentId ? { scopeDepartmentId: q.departmentId } : {}),
      };

      const [items, total] = await Promise.all([
        tx.auditEvent.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: limit,
          include: {
            actor: {
              select: { institutionalId: true, fullName: true },
            },
          },
        }),
        tx.auditEvent.count({ where }),
      ]);

      return { items, total, limit };
    });
  }

  @RequireCapability('AUDIT_VIEW')
  @Get('export')
  async exportCsv(@Query() rawQuery: unknown, @Req() req: Request, @Res() res: Response) {
    const parsed = AuditEventQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: parsed.error.issues.map((i) => i.message).join('; '),
      });
    }

    const q = parsed.data;
    const limit = q.limit ?? 100;
    const auth = req.auth!;

    const items = await this.db.withRls(
      { userId: auth.userId, activeRole: auth.activeRole },
      (tx) =>
        tx.auditEvent.findMany({
          where: {
            ...(q.action ? { action: q.action } : {}),
            ...(q.entityType ? { entityType: q.entityType } : {}),
            ...(q.actorId ? { actorId: q.actorId } : {}),
            ...(q.departmentId ? { scopeDepartmentId: q.departmentId } : {}),
          },
          orderBy: { createdAt: 'desc' },
          take: Math.min(limit, 1000),
          include: {
            actor: { select: { institutionalId: true, fullName: true } },
          },
        }),
    );

    const header = [
      'created_at',
      'action',
      'actor_institutional_id',
      'actor_role',
      'entity_type',
      'entity_id',
      'scope_department_id',
      'reason',
      'correlation_id',
    ].join(',');

    const rows = items.map((ev) =>
      [
        ev.createdAt.toISOString(),
        ev.action,
        ev.actor?.institutionalId ?? 'SYSTEM',
        ev.actorRole ?? '',
        ev.entityType,
        ev.entityId,
        ev.scopeDepartmentId ?? '',
        ev.reason ?? '',
        ev.correlationId,
      ]
        .map((v) => sanitizeCsvCell(v))
        .join(','),
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="audit-events.csv"');
    res.send([header, ...rows].join('\r\n'));
  }
}

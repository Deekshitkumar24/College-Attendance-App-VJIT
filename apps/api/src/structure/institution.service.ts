import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  NotImplementedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  MissingStatusDefinitionError,
  StatusDefinitionAmbiguityError,
  resolveStatusDefinitionForDate,
  validateStatusDefinitionInput,
  type AttendanceStatusCode,
  type StatusCountsAs,
  type StatusDefinitionRecord,
} from '@attendpro/domain';
import type {
  CreateStatusVersionInput,
  InitInstitutionInput,
  UpdateInstitutionInput,
} from '@attendpro/shared';
import { AuditService } from '../audit/audit.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertNonExamCaller, rethrowPgStructureError } from './structure-utils.js';

@Injectable()
export class InstitutionService {
  constructor(
    private readonly db: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getProfile(auth: AuthContext) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const profile = await tx.institutionProfile.findUnique({
        where: { singletonKey: true },
      });
      if (!profile) {
        throw new NotFoundException({
          code: 'INSTITUTION_NOT_INITIALISED',
          message: 'Institution profile has not been initialised yet.',
        });
      }
      return profile;
    });
  }

  async initProfile(auth: AuthContext, input: InitInstitutionInput) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN may initialise the institution profile.',
      });
    }

    try {
      const outcome = await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const rows = await tx.$queryRaw<Array<{ ok: boolean; status_code: string }>>`
            SELECT ok, status_code
            FROM public.app_init_institution_profile(
              ${input.institutionName}::text,
              ${input.shortName ?? null}::text,
              ${input.letterheadHeader ?? null}::text,
              ${input.letterheadFooter ?? null}::text,
              ${input.workingDays}::text[],
              ${input.periodsPerDay}::smallint,
              ${input.baselineEffectiveFrom}::date
            )
          `;
          const res = rows[0];
          if (!res?.ok) {
            // Return cleanly so withRls COMMITS the institution.init_rejected audit row
            return {
              ok: false as const,
              statusCode: res?.status_code ?? 'ALREADY_INITIALISED',
              profile: null,
            };
          }
          const profile = await tx.institutionProfile.findUniqueOrThrow({
            where: { singletonKey: true },
          });
          return { ok: true as const, statusCode: res.status_code, profile };
        },
      );
      if (!outcome.ok || !outcome.profile) {
        throw new ConflictException({
          code: outcome.statusCode,
          message: 'Institution profile is already initialised.',
        });
      }
      return { statusCode: outcome.statusCode, profile: outcome.profile };
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  async updateProfile(auth: AuthContext, input: UpdateInstitutionInput, correlationId: string) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN may update institution settings.',
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          const existing = await tx.institutionProfile.findUnique({
            where: { singletonKey: true },
          });
          if (!existing) {
            throw new NotFoundException({
              code: 'INSTITUTION_NOT_INITIALISED',
              message: 'Run institution initialization first.',
            });
          }

          const updated = await tx.institutionProfile.update({
            where: { singletonKey: true },
            data: {
              ...(input.institutionName !== undefined
                ? { institutionName: input.institutionName.trim() }
                : {}),
              ...(input.shortName !== undefined ? { shortName: input.shortName } : {}),
              ...(input.letterheadHeader !== undefined
                ? { letterheadHeader: input.letterheadHeader }
                : {}),
              ...(input.letterheadFooter !== undefined
                ? { letterheadFooter: input.letterheadFooter }
                : {}),
              ...(input.workingDays !== undefined ? { workingDays: input.workingDays } : {}),
              ...(input.periodsPerDay !== undefined ? { periodsPerDay: input.periodsPerDay } : {}),
              updatedById: auth.userId,
            },
          });

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'institution_profile',
            entityId: 'singleton',
            action: 'institution.updated',
            oldJson: {
              institutionName: existing.institutionName,
              periodsPerDay: existing.periodsPerDay,
              workingDays: existing.workingDays,
            },
            newJson: {
              institutionName: updated.institutionName,
              periodsPerDay: updated.periodsPerDay,
              workingDays: updated.workingDays,
            },
            reason: input.reason ?? 'Institution profile updated',
            correlationId,
          });

          return updated;
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }

  rejectDeferredLogoUpload(): never {
    throw new NotImplementedException({
      code: 'LOGO_UPLOAD_DEFERRED_Q15',
      message:
        'Institution logo upload is deferred pending owner authorization Q-15 and StoragePort contract extension.',
    });
  }

  async listStatuses(auth: AuthContext) {
    assertNonExamCaller(auth.activeRole);
    return this.db.withRls({ userId: auth.userId, activeRole: auth.activeRole }, async (tx) => {
      const rows = await tx.attendanceStatusDefinition.findMany({
        orderBy: [{ code: 'asc' }, { versionNo: 'asc' }],
      });
      return rows.map((r) => ({
        ...r,
        weight: r.weight === null ? null : Number(r.weight),
        effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10),
        effectiveTo: r.effectiveTo === null ? null : r.effectiveTo.toISOString().slice(0, 10),
      }));
    });
  }

  async resolveStatusForDate(auth: AuthContext, code: AttendanceStatusCode, dateYmd: string) {
    assertNonExamCaller(auth.activeRole);
    const list = await this.listStatuses(auth);
    const domainList: StatusDefinitionRecord[] = list.map((r) => ({
      id: r.id,
      code: r.code as AttendanceStatusCode,
      versionNo: r.versionNo,
      label: r.label,
      countsAs: r.countsAs as StatusCountsAs,
      weight: r.weight,
      isSystemLocked: r.isSystemLocked,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo,
    }));
    try {
      return resolveStatusDefinitionForDate(domainList, code, dateYmd);
    } catch (err) {
      if (err instanceof MissingStatusDefinitionError) {
        throw new UnprocessableEntityException({
          code: err.code,
          message: err.message,
        });
      }
      if (err instanceof StatusDefinitionAmbiguityError) {
        throw new ConflictException({
          code: err.code,
          message: err.message,
        });
      }
      throw err;
    }
  }

  /**
   * Executes directly as `attendpro_app` under `MAIN_ADMIN` `withRls` (`M2_SCHEMA_DESIGN §5.2`):
   * 1) pg_advisory_xact_lock BEFORE reading/updating the chain
   * 2) SELECT ... FOR UPDATE on open tail
   * 3) UPDATE (effective_to)
   * 4) INSERT successor
   * 5) atomic audit_events + deferred #36 verification at COMMIT
   */
  async createStatusVersion(
    auth: AuthContext,
    input: CreateStatusVersionInput,
    correlationId: string,
  ) {
    if (auth.activeRole !== 'MAIN_ADMIN') {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'Only MAIN_ADMIN may create attendance status versions.',
      });
    }

    const domainValid = validateStatusDefinitionInput({
      code: input.code,
      label: input.label,
      countsAs: input.countsAs,
      weight: input.weight,
    });
    if (!domainValid.valid) {
      throw new UnprocessableEntityException({
        code: 'INVALID_STATUS_DEFINITION',
        message: domainValid.reason,
      });
    }

    try {
      return await this.db.withRls(
        { userId: auth.userId, activeRole: auth.activeRole },
        async (tx) => {
          await tx.$executeRaw`
            SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(${'status_code:' + input.code}), 202)
          `;

          const tailRows = await tx.$queryRaw<
            Array<{
              id: string;
              version_no: number;
              effective_from: Date;
              is_system_locked: boolean;
            }>
          >`
            SELECT id, version_no, effective_from, is_system_locked
            FROM public.attendance_status_definitions
            WHERE code = ${input.code}
              AND effective_to IS NULL
            FOR UPDATE
          `;

          const openTail = tailRows[0];
          if (!openTail) {
            throw new UnprocessableEntityException({
              code: 'MISSING_STATUS_BASELINE',
              message: 'Initialize the institution baseline before replacing status versions.',
            });
          }
          if (openTail.is_system_locked) {
            throw new UnprocessableEntityException({
              code: 'SYSTEM_LOCKED_STATUS',
              message: 'Locked system statuses cannot be modified.',
            });
          }

          const openFromYmd = openTail.effective_from.toISOString().slice(0, 10);
          if (input.effectiveFrom <= openFromYmd) {
            throw new UnprocessableEntityException({
              code: 'INVALID_EFFECTIVE_DATE',
              message: `New version effectiveFrom (${input.effectiveFrom}) must be strictly after open version start (${openFromYmd}).`,
            });
          }

          await tx.$executeRaw`
            UPDATE public.attendance_status_definitions
            SET effective_to = ${input.effectiveFrom}::date
            WHERE id = ${openTail.id}::uuid
          `;

          const nextVersion = openTail.version_no + 1;
          const inserted = await tx.$queryRaw<Array<{ id: string }>>`
            INSERT INTO public.attendance_status_definitions (
              code, version_no, label, counts_as, weight, is_system_locked, effective_from, effective_to, created_by_id
            ) VALUES (
              ${input.code},
              ${nextVersion},
              ${input.label.trim()},
              ${input.countsAs},
              ${input.weight}::numeric(3,2),
              false,
              ${input.effectiveFrom}::date,
              NULL,
              ${auth.userId}::uuid
            )
            RETURNING id
          `;

          await this.audit.recordInTx(tx, {
            actorId: auth.userId,
            actorRole: auth.activeRole,
            entityType: 'attendance_status_definition',
            entityId: inserted[0]!.id,
            action: 'attendance_status.version_created',
            oldJson: { code: input.code, closedVersionNo: openTail.version_no },
            newJson: {
              code: input.code,
              versionNo: nextVersion,
              countsAs: input.countsAs,
              weight: input.weight,
              effectiveFrom: input.effectiveFrom,
            },
            reason: input.reason,
            correlationId,
          });

          return {
            id: inserted[0]!.id,
            code: input.code,
            versionNo: nextVersion,
            label: input.label.trim(),
            countsAs: input.countsAs,
            weight: input.weight,
            effectiveFrom: input.effectiveFrom,
            effectiveTo: null,
          };
        },
      );
    } catch (err) {
      rethrowPgStructureError(err);
    }
  }
}

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  CommitImportSchema,
  CreateImportMappingSchema,
  IMPORT_LIMITS,
  RollbackImportSchema,
  TriggerImportInvitesSchema,
  UpdateImportMappingSchema,
  UuidSchema,
  ValidateImportSchema,
} from '@attendpro/shared';
import type { Request, Response } from 'express';
import { AllowDelegateCapability, RequireCapability } from '../auth/decorators.js';
import { parseStructureBody } from '../structure/structure-utils.js';
import { ImportsService } from './imports.service.js';

interface UploadedMultipartFile {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

@Controller('imports')
export class ImportsController {
  constructor(private readonly importsService: ImportsService) {}

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Get()
  listJobs(@Req() req: Request) {
    return this.importsService.listJobs(req.auth!);
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Get('mappings')
  listMappings(@Req() req: Request) {
    return this.importsService.listMappings(req.auth!);
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Post('mappings')
  createMapping(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateImportMappingSchema, rawBody);
    return this.importsService.createMapping(
      req.auth!,
      body,
      req.correlationId || 'import-mapping-create',
    );
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Patch('mappings/:id')
  updateMapping(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(UpdateImportMappingSchema, rawBody);
    return this.importsService.updateMapping(
      req.auth!,
      id,
      body,
      req.correlationId || 'import-mapping-update',
    );
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: IMPORT_LIMITS.MAX_FILE_BYTES + 1024,
        files: 1,
      },
    }),
  )
  uploadFile(
    @UploadedFile() file: UploadedMultipartFile,
    @Body() body: { departmentId?: string; sectionId?: string; mappingId?: string; deferScan?: string },
    @Req() req: Request,
  ) {
    const parseOptUuid = (v: string | undefined, name: string): string | null => {
      if (!v || !v.trim()) return null;
      const check = UuidSchema.safeParse(v.trim());
      if (!check.success) {
        throw new BadRequestException({ code: 'VALIDATION_ERROR', message: `Invalid UUID for ${name}.` });
      }
      return check.data;
    };

    return this.importsService.uploadFile(
      req.auth!,
      file,
      {
        departmentId: parseOptUuid(body?.departmentId, 'departmentId'),
        sectionId: parseOptUuid(body?.sectionId, 'sectionId'),
        mappingId: parseOptUuid(body?.mappingId, 'mappingId'),
      },
      req.correlationId || 'import-upload',
      { deferScanToWorker: body?.deferScan === 'true' },
    );
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Get(':id')
  getJobDetail(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.importsService.getJobDetail(req.auth!, id);
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Get(':id/rows')
  getJobRows(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('offset') offset: string | undefined,
    @Query('limit') limit: string | undefined,
    @Req() req: Request,
  ) {
    return this.importsService.getJobRows(
      req.auth!,
      id,
      offset ? Number(offset) || 0 : 0,
      limit ? Number(limit) || 100 : 100,
    );
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Post(':id/inspect')
  @HttpCode(200)
  inspectJob(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.importsService.inspectJob(req.auth!, id, req.correlationId || 'import-inspect');
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Post(':id/validate')
  @HttpCode(200)
  validateJob(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(ValidateImportSchema, rawBody ?? {});
    return this.importsService.validateJob(
      req.auth!,
      id,
      body,
      req.correlationId || 'import-validate',
    );
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Get(':id/error-workbook')
  async downloadErrorWorkbook(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const file = await this.importsService.downloadErrorWorkbook(req.auth!, id);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.buffer);
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Post(':id/commit')
  @HttpCode(202)
  async commitJob(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Query('inline') inline: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parseStructureBody(CommitImportSchema, rawBody);
    const result = await this.importsService.commitJob(
      req.auth!,
      id,
      body,
      req.correlationId || 'import-commit',
      { executeInline: inline !== 'false' && process.env.IMPORT_QUEUE_ONLY !== 'true' },
    );
    if (result.replayed) {
      res.status(200);
    }
    return result;
  }

  @RequireCapability('IMPORT_STUDENTS')
  @AllowDelegateCapability('manage_student_profile')
  @Post(':id/retry-commit')
  @HttpCode(202)
  retryCommitJob(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('inline') inline: string | undefined,
    @Req() req: Request,
  ) {
    return this.importsService.retryCommitJob(
      req.auth!,
      id,
      req.correlationId || 'import-retry-commit',
      { executeInline: inline !== 'false' && process.env.IMPORT_QUEUE_ONLY !== 'true' },
    );
  }

  @RequireCapability('IMPORT_STUDENTS')
  @Post(':id/rescan')
  @HttpCode(202)
  rescanJob(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('inline') inline: string | undefined,
    @Req() req: Request,
  ) {
    return this.importsService.requestManualRescan(
      req.auth!,
      id,
      req.correlationId || 'import-rescan',
      { executeInline: inline !== 'false' && process.env.IMPORT_QUEUE_ONLY !== 'true' },
    );
  }

  @RequireCapability('IMPORT_STUDENTS')
  @Post(':id/rollback')
  @HttpCode(200)
  rollbackJob(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(RollbackImportSchema, rawBody);
    return this.importsService.rollbackJob(
      req.auth!,
      id,
      body,
      req.correlationId || 'import-rollback',
    );
  }

  @RequireCapability('USER_ACCOUNT_WRITE')
  @Post(':id/trigger-invites')
  @HttpCode(202)
  triggerInvites(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(TriggerImportInvitesSchema, rawBody);
    return this.importsService.triggerInvites(
      req.auth!,
      id,
      body,
      req.correlationId || 'import-trigger-invites',
    );
  }

  @RequireCapability('USER_ACCOUNT_WRITE')
  @Post(':id/retry-invites')
  @HttpCode(202)
  retryInvites(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(TriggerImportInvitesSchema, rawBody);
    return this.importsService.triggerInvites(
      req.auth!,
      id,
      body,
      req.correlationId || 'import-retry-invites',
    );
  }
}

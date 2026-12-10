import { Body, Controller, Get, HttpCode, Patch, Post, Query, Req } from '@nestjs/common';
import {
  CreateStatusVersionSchema,
  InitInstitutionSchema,
  StatusCodeSchema,
  UpdateInstitutionSchema,
  YmdDateSchema,
} from '@attendpro/shared';
import type { Request } from 'express';
import { RequireCapability } from '../auth/decorators.js';
import { InstitutionService } from './institution.service.js';
import { parseStructureBody } from './structure-utils.js';

@Controller()
export class InstitutionController {
  constructor(private readonly institutionService: InstitutionService) {}

  @Get('institution')
  getProfile(@Req() req: Request) {
    return this.institutionService.getProfile(req.auth!);
  }

  @RequireCapability('POLICY_SET')
  @Post('institution/init')
  initProfile(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(InitInstitutionSchema, rawBody);
    return this.institutionService.initProfile(req.auth!, body);
  }

  @RequireCapability('POLICY_SET')
  @Patch('institution')
  updateProfile(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(UpdateInstitutionSchema, rawBody);
    return this.institutionService.updateProfile(
      req.auth!,
      body,
      req.correlationId || 'institution-update',
    );
  }

  @RequireCapability('POLICY_SET')
  @Post('institution/logo')
  @HttpCode(501)
  uploadLogoDeferred() {
    return this.institutionService.rejectDeferredLogoUpload();
  }

  @Get('attendance-statuses')
  listStatuses(
    @Req() req: Request,
    @Query('code') code?: string,
    @Query('date') date?: string,
  ) {
    if (code && date) {
      const parsedCode = parseStructureBody(StatusCodeSchema, code);
      const parsedDate = parseStructureBody(YmdDateSchema, date);
      return this.institutionService.resolveStatusForDate(req.auth!, parsedCode, parsedDate);
    }
    return this.institutionService.listStatuses(req.auth!);
  }

  @RequireCapability('POLICY_SET')
  @Post('attendance-statuses/versions')
  createStatusVersion(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateStatusVersionSchema, rawBody);
    return this.institutionService.createStatusVersion(
      req.auth!,
      body,
      req.correlationId || 'status-version-create',
    );
  }
}

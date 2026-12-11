import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  AssignHodSchema,
  CreateDelegateSchema,
  CreateDepartmentSchema,
  ReasonOnlySchema,
  UpdateDepartmentSchema,
} from '@attendpro/shared';
import type { Request } from 'express';
import { AllowDelegateCapability, RequireCapability } from '../auth/decorators.js';
import { DepartmentsService } from './departments.service.js';
import { parseStructureBody } from './structure-utils.js';

@Controller()
export class DepartmentsController {
  constructor(private readonly departmentsService: DepartmentsService) {}

  @Get('departments')
  listDepartments(@Req() req: Request) {
    return this.departmentsService.listDepartments(req.auth!);
  }

  @RequireCapability('ORG_DEPARTMENT_WRITE')
  @Post('departments')
  createDepartment(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateDepartmentSchema, rawBody);
    return this.departmentsService.createDepartment(
      req.auth!,
      body,
      req.correlationId || 'department-create',
    );
  }

  @RequireCapability('ORG_DEPARTMENT_WRITE')
  @Patch('departments/:id')
  updateDepartment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(UpdateDepartmentSchema, rawBody);
    return this.departmentsService.updateDepartment(
      req.auth!,
      id,
      body,
      req.correlationId || 'department-update',
    );
  }

  @RequireCapability('ORG_HOD_ASSIGN')
  @Post('departments/:id/hod')
  assignHod(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(AssignHodSchema, rawBody);
    return this.departmentsService.assignOrReplaceHod(
      req.auth!,
      id,
      body,
      req.correlationId || 'hod-assign',
      'ASSIGN',
    );
  }

  @RequireCapability('ORG_HOD_ASSIGN')
  @Post('departments/:id/hod/replace')
  @HttpCode(200)
  replaceHod(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(AssignHodSchema, rawBody);
    return this.departmentsService.assignOrReplaceHod(
      req.auth!,
      id,
      body,
      req.correlationId || 'hod-replace',
      'REPLACE',
    );
  }

  @RequireCapability('ORG_HOD_ASSIGN')
  @Post('departments/:id/hod/revoke')
  @HttpCode(200)
  revokeHod(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(ReasonOnlySchema, rawBody);
    return this.departmentsService.revokeHod(
      req.auth!,
      id,
      body.reason,
      req.correlationId || 'hod-revoke',
    );
  }

  @RequireCapability('ORG_HOD_ASSIGN')
  @Post('departments/:id/hod/reconcile')
  @HttpCode(200)
  reconcileHod(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(ReasonOnlySchema, rawBody);
    return this.departmentsService.reconcileStaleHod(req.auth!, id, body.reason);
  }

  @Get('departments/:id/delegates')
  listDelegates(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.departmentsService.listDelegates(req.auth!, id);
  }

  @RequireCapability('ROLE_ASSIGNMENT_WRITE')
  @AllowDelegateCapability('manage_sections')
  @Post('departments/:id/delegates')
  createDelegate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(CreateDelegateSchema, rawBody);
    return this.departmentsService.createDelegate(
      req.auth!,
      id,
      body,
      req.correlationId || 'delegate-grant',
    );
  }

  @RequireCapability('ROLE_ASSIGNMENT_WRITE')
  @Post('departments/:id/delegates/:delegateId/revoke')
  @HttpCode(200)
  revokeDelegate(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('delegateId', ParseUUIDPipe) delegateId: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(ReasonOnlySchema, rawBody);
    return this.departmentsService.revokeDelegate(
      req.auth!,
      id,
      delegateId,
      body.reason,
      req.correlationId || 'delegate-revoke',
    );
  }
}

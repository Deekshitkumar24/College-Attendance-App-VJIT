import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  CreateRoleAssignmentRequestSchema,
  InviteUserRequestSchema,
  ReasonBodySchema,
} from '@attendpro/shared';
import type { Request } from 'express';
import { ZodType } from 'zod';
import { RequireCapability } from '../auth/decorators.js';
import { UsersService } from './users.service.js';

function parseBody<T>(schema: ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: result.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
    });
  }
  return result.data;
}

@Controller()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @RequireCapability('USER_ACCOUNT_WRITE')
  @Get('users')
  listUsers(@Req() req: Request) {
    return this.usersService.listUsers(req.auth!);
  }

  @RequireCapability('USER_ACCOUNT_WRITE')
  @Post('users/invite')
  inviteUser(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseBody(InviteUserRequestSchema, rawBody);
    return this.usersService.inviteUser(req.auth!, body, req.correlationId || 'invite-user');
  }

  @RequireCapability('USER_ACCOUNT_WRITE')
  @Post('users/:id/resend-invite')
  @HttpCode(200)
  resendInvite(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.usersService.resendInvite(req.auth!, id, req.correlationId || 'resend-invite');
  }

  @RequireCapability('ROLE_ASSIGNMENT_WRITE')
  @Post('users/:id/roles')
  assignRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const merged =
      rawBody && typeof rawBody === 'object' ? { ...(rawBody as object), userId: id } : { userId: id };
    const body = parseBody(CreateRoleAssignmentRequestSchema, merged);
    return this.usersService.assignRole(req.auth!, id, body, req.correlationId || 'assign-role');
  }

  @RequireCapability('ROLE_ASSIGNMENT_WRITE')
  @Post('users/:id/roles/:assignmentId/revoke')
  @HttpCode(200)
  revokeRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseBody(ReasonBodySchema, rawBody);
    return this.usersService.revokeRole(
      req.auth!,
      id,
      assignmentId,
      body.reason,
      req.correlationId || 'revoke-role',
    );
  }

  @RequireCapability('USER_ACCOUNT_WRITE')
  @Post('users/:id/suspend')
  @HttpCode(200)
  suspendUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseBody(ReasonBodySchema, rawBody);
    return this.usersService.setUserAccountStatus(
      req.auth!,
      id,
      'SUSPENDED',
      body.reason,
      req.correlationId || 'suspend-user',
    );
  }

  @RequireCapability('USER_ACCOUNT_WRITE')
  @Post('users/:id/deactivate')
  @HttpCode(200)
  deactivateUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseBody(ReasonBodySchema, rawBody);
    return this.usersService.setUserAccountStatus(
      req.auth!,
      id,
      'DEACTIVATED',
      body.reason,
      req.correlationId || 'deactivate-user',
    );
  }

  @RequireCapability('USER_ACCOUNT_WRITE')
  @Post('users/:id/reactivate')
  @HttpCode(200)
  reactivateUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseBody(ReasonBodySchema, rawBody);
    return this.usersService.setUserAccountStatus(
      req.auth!,
      id,
      'ACTIVE',
      body.reason,
      req.correlationId || 'reactivate-user',
    );
  }

  @RequireCapability('ORG_DEPARTMENT_READ')
  @Get('scope-check/departments/:departmentId')
  getScopedDepartmentOverview(
    @Param('departmentId', ParseUUIDPipe) departmentId: string,
    @Req() req: Request,
  ) {
    return this.usersService.getScopedDepartmentOverview(req.auth!, departmentId);
  }
}

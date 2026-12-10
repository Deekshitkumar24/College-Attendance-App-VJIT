import {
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
} from '@nestjs/common';
import {
  CreateStudentSchema,
  LinkStudentUserSchema,
  TransferStudentSchema,
  UpdateParentContactSchema,
  UpdateStudentSchema,
} from '@attendpro/shared';
import type { Request, Response } from 'express';
import { AllowDelegateCapability, RequireCapability } from '../auth/decorators.js';
import { StudentsService } from './students.service.js';
import { parseStructureBody } from './structure-utils.js';

@Controller()
export class StudentsController {
  constructor(private readonly studentsService: StudentsService) {}

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('manage_student_profile')
  @Post('students')
  createStudent(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateStudentSchema, rawBody);
    return this.studentsService.createStudent(
      req.auth!,
      body,
      req.correlationId || 'student-create',
    );
  }

  @Get('students/:id')
  getStudentById(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.studentsService.getStudentById(
      req.auth!,
      id,
      req.correlationId || 'student-profile-view',
    );
  }

  @Get('students/:id/enrolments')
  getStudentEnrolments(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.studentsService.getStudentEnrolments(
      req.auth!,
      id,
      req.correlationId || 'student-history-view',
    );
  }

  @Get('sections/:id/students')
  listSectionStudents(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.studentsService.listSectionStudents(req.auth!, id);
  }

  @Get('sections/:id/enrolments')
  listSectionEnrolments(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('includeClosed') includeClosed: string | undefined,
    @Req() req: Request,
  ) {
    return this.studentsService.listSectionEnrolments(
      req.auth!,
      id,
      includeClosed === 'true',
    );
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('manage_student_profile')
  @Patch('students/:id')
  updateStudent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(UpdateStudentSchema, rawBody);
    return this.studentsService.updateStudentProfile(
      req.auth!,
      id,
      body,
      req.correlationId || 'student-profile-update',
    );
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @Patch('students/:id/parent-contact')
  updateParentContact(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(UpdateParentContactSchema, rawBody);
    return this.studentsService.updateParentContact(
      req.auth!,
      id,
      body,
      req.correlationId || 'student-parent-update',
    );
  }

  @RequireCapability('USER_ACCOUNT_WRITE')
  @Patch('students/:id/link-user')
  linkStudentUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(LinkStudentUserSchema, rawBody);
    return this.studentsService.linkStudentUser(
      req.auth!,
      id,
      body,
      req.correlationId || 'student-user-link',
    );
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('transfer_student')
  @Post('students/:id/transfer')
  @HttpCode(201)
  async transferStudent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const body = parseStructureBody(TransferStudentSchema, rawBody);
    const result = await this.studentsService.transferStudent(
      req.auth!,
      id,
      body,
      req.correlationId || 'student-transfer',
    );
    if (result.idempotentReplay) {
      res.status(200);
    }
    return result.enrolment;
  }
}

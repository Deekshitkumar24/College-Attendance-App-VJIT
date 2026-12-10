import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  CreateAcademicYearSchema,
  CreateFacultyAllocationSchema,
  CreateHolidaySchema,
  CreateOfferingSchema,
  CreateProgrammeSchema,
  CreateSectionSchema,
  CreateSemesterSchema,
  CreateSubjectSchema,
  UpdateSectionInchargesSchema,
  UpsertSubgroupConfigSchema,
} from '@attendpro/shared';
import type { Request } from 'express';
import { AllowDelegateCapability, RequireCapability } from '../auth/decorators.js';
import { AcademicsService } from './academics.service.js';
import { parseStructureBody } from './structure-utils.js';

@Controller()
export class AcademicsController {
  constructor(private readonly academicsService: AcademicsService) {}

  @Get('programmes')
  listProgrammes(@Req() req: Request, @Query('departmentId') departmentId?: string) {
    return this.academicsService.listProgrammes(req.auth!, departmentId);
  }

  @RequireCapability('ORG_TERM_WRITE')
  @AllowDelegateCapability('manage_programmes')
  @Post('programmes')
  createProgramme(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateProgrammeSchema, rawBody);
    return this.academicsService.createProgramme(
      req.auth!,
      body,
      req.correlationId || 'programme-create',
    );
  }

  @Get('academic-years')
  listAcademicYears(@Req() req: Request) {
    return this.academicsService.listAcademicYears(req.auth!);
  }

  @RequireCapability('ORG_TERM_WRITE')
  @AllowDelegateCapability('manage_programmes')
  @Post('academic-years')
  createAcademicYear(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateAcademicYearSchema, rawBody);
    return this.academicsService.createAcademicYear(
      req.auth!,
      body,
      req.correlationId || 'academic-year-create',
    );
  }

  @RequireCapability('ORG_TERM_WRITE')
  @AllowDelegateCapability('manage_programmes')
  @Post('semesters')
  createSemester(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateSemesterSchema, rawBody);
    return this.academicsService.createSemester(
      req.auth!,
      body,
      req.correlationId || 'semester-create',
    );
  }

  @Get('sections')
  listSections(@Req() req: Request, @Query('departmentId') departmentId?: string) {
    return this.academicsService.listSections(req.auth!, departmentId);
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('manage_sections')
  @Post('sections')
  createSection(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateSectionSchema, rawBody);
    return this.academicsService.createSection(
      req.auth!,
      body,
      req.correlationId || 'section-create',
    );
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('manage_section_incharges')
  @Post('sections/:id/incharges')
  updateSectionInchargesPost(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(UpdateSectionInchargesSchema, rawBody);
    return this.academicsService.updateSectionIncharges(
      req.auth!,
      id,
      body,
      req.correlationId || 'section-incharge-update',
    );
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('manage_section_incharges')
  @Patch('sections/:id/incharge')
  updateSectionInchargesPatch(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(UpdateSectionInchargesSchema, rawBody);
    return this.academicsService.updateSectionIncharges(
      req.auth!,
      id,
      body,
      req.correlationId || 'section-incharge-update',
    );
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('manage_sections')
  @Put('sections/:id/subgroups')
  upsertSubgroups(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() rawBody: unknown,
    @Req() req: Request,
  ) {
    const body = parseStructureBody(UpsertSubgroupConfigSchema, rawBody);
    return this.academicsService.upsertSubgroupConfig(
      req.auth!,
      id,
      body,
      req.correlationId || 'section-subgroups-upsert',
    );
  }

  @Get('subjects')
  listSubjects(@Req() req: Request, @Query('departmentId') departmentId?: string) {
    return this.academicsService.listSubjects(req.auth!, departmentId);
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('manage_subjects_and_offerings')
  @Post('subjects')
  createSubject(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateSubjectSchema, rawBody);
    return this.academicsService.createSubject(
      req.auth!,
      body,
      req.correlationId || 'subject-create',
    );
  }

  @Get('offerings')
  listOfferings(@Req() req: Request, @Query('sectionId') sectionId?: string) {
    return this.academicsService.listOfferings(req.auth!, sectionId);
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('manage_subjects_and_offerings')
  @Post('offerings')
  createOffering(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateOfferingSchema, rawBody);
    return this.academicsService.createOffering(
      req.auth!,
      body,
      req.correlationId || 'offering-create',
    );
  }

  @RequireCapability('ORG_SECTION_WRITE')
  @AllowDelegateCapability('manage_allocations')
  @Post('allocations')
  createAllocation(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateFacultyAllocationSchema, rawBody);
    return this.academicsService.createAllocation(
      req.auth!,
      body,
      req.correlationId || 'allocation-create',
    );
  }

  @Get('holidays')
  listHolidays(@Req() req: Request) {
    return this.academicsService.listHolidays(req.auth!);
  }

  @RequireCapability('ORG_TERM_WRITE')
  @AllowDelegateCapability('manage_holidays')
  @Post('holidays')
  createHoliday(@Body() rawBody: unknown, @Req() req: Request) {
    const body = parseStructureBody(CreateHolidaySchema, rawBody);
    return this.academicsService.createHoliday(
      req.auth!,
      body,
      req.correlationId || 'holiday-create',
    );
  }
}

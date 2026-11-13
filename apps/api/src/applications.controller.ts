import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import { apiSuccess, paginationSchema } from '@applykestrel/shared';
import { z } from 'zod';
import { ApiKeyGuard } from './api-key.guard.js';
import { ApplicationsService } from './applications.service.js';
import { SubmissionsService } from './submissions.service.js';

const statuses = ['DISCOVERED', 'MATCHED', 'APPROVED', 'PREPARED', 'SUBMITTING', 'SUBMITTED', 'FAILED', 'SKIPPED', 'NEEDS_REVIEW'] as const;
const listSchema = paginationSchema.extend({ candidateId: z.uuid().optional(), status: z.enum(statuses).optional() });
const regenerateSchema = z.object({ instructions: z.string().trim().min(1).max(5000) }).strict();

@Controller('applications')
@UseGuards(ApiKeyGuard)
export class ApplicationsController {
  public constructor(@Inject(ApplicationsService) private readonly applications: ApplicationsService, @Inject(SubmissionsService) private readonly submissions: SubmissionsService) {}
  @Get() async list(@Query() query: Record<string, unknown>): Promise<object> { const input = listSchema.parse(query); const result = await this.applications.list(input.candidateId, input.status, (input.page - 1) * input.pageSize, input.pageSize); return apiSuccess(result.items, { page: input.page, pageSize: input.pageSize, total: result.total, totalPages: Math.ceil(result.total / input.pageSize) }); }
  @Get('artifacts/:id') async artifact(@Param('id') id: string): Promise<object> { return apiSuccess(await this.applications.artifact(z.uuid().parse(id))); }
  @Get(':id') async get(@Param('id') id: string): Promise<object> { return apiSuccess(await this.applications.get(z.uuid().parse(id))); }
  @Post(':id/regenerate') @HttpCode(200) async regenerate(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = regenerateSchema.parse(body); return apiSuccess(await this.applications.regenerate(z.uuid().parse(id), input.instructions)); }
  @Post(':id/accept') @HttpCode(200) async accept(@Param('id') id: string): Promise<object> { const applicationId = z.uuid().parse(id); const application = await this.applications.accept(applicationId); const submission = await this.submissions.request(applicationId); return apiSuccess({ application, submission }); }
  @Post(':id/reject') @HttpCode(200) async reject(@Param('id') id: string): Promise<object> { return apiSuccess(await this.applications.reject(z.uuid().parse(id))); }
}

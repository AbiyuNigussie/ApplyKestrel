import { Body, Controller, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { apiSuccess } from '@applykestrel/shared';
import { generatedApplicationSchema } from '@applykestrel/applications';
import { z } from 'zod';
import { ApiKeyGuard } from './api-key.guard.js';
import { ApplicationsService } from './applications.service.js';

const claimSchema = z.object({ candidateId: z.uuid().optional() }).strict();
const leaseSchema = z.object({ leaseToken: z.string().min(20) }).strict();
const completeSchema = generatedApplicationSchema.extend({ leaseToken: z.string().min(20) });
const failSchema = leaseSchema.extend({ error: z.string().min(1).max(2000) });

@Controller('agent/preparations')
@UseGuards(ApiKeyGuard)
export class PreparationsController {
  public constructor(@Inject(ApplicationsService) private readonly applications: ApplicationsService) {}
  @Post('claim') @HttpCode(200) async claim(@Body() body: unknown): Promise<object> { const input = claimSchema.parse(body ?? {}); return apiSuccess(await this.applications.claimPreparation(input.candidateId)); }
  @Post(':id/context') @HttpCode(200) async context(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = leaseSchema.parse(body); return apiSuccess(await this.applications.preparationContext(z.uuid().parse(id), input.leaseToken)); }
  @Post(':id/complete') @HttpCode(200) async complete(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = completeSchema.parse(body); const { leaseToken, ...generated } = input; return apiSuccess(await this.applications.completePreparation(z.uuid().parse(id), leaseToken, generated)); }
  @Post(':id/fail') @HttpCode(200) async fail(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = failSchema.parse(body); return apiSuccess(await this.applications.failPreparation(z.uuid().parse(id), input.leaseToken, input.error)); }
}

import { Body, Controller, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { apiSuccess } from '@applykestrel/shared';
import { z } from 'zod';
import { ApiKeyGuard } from './api-key.guard.js';
import { NotificationsService } from './notifications.service.js';
import { ApplicationsService } from './applications.service.js';

const claimSchema = z.object({ candidateId: z.uuid().optional() }).strict();
const leaseSchema = z.object({ leaseToken: z.string().min(20), externalMessageId: z.string().min(1).max(300).optional() }).strict();
const failSchema = z.object({ leaseToken: z.string().min(20), error: z.string().min(1).max(2000) }).strict();

@Controller('agent/notifications')
@UseGuards(ApiKeyGuard)
export class NotificationsController {
  public constructor(@Inject(NotificationsService) private readonly notifications: NotificationsService, @Inject(ApplicationsService) private readonly applications: ApplicationsService) {}
  @Post('claim') @HttpCode(200) async claim(@Body() body: unknown): Promise<object> { const input = claimSchema.parse(body ?? {}); return apiSuccess(await this.notifications.claim(input.candidateId)); }
  @Post(':id/complete') @HttpCode(200) async complete(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = leaseSchema.parse(body); return apiSuccess(await this.notifications.complete(z.uuid().parse(id), input.leaseToken, input.externalMessageId)); }
  @Post(':id/fail') @HttpCode(200) async fail(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = failSchema.parse(body); return apiSuccess(await this.notifications.fail(z.uuid().parse(id), input.leaseToken, input.error)); }
  @Post(':id/dismiss') @HttpCode(200) async dismiss(@Param('id') id: string): Promise<object> { return apiSuccess(await this.notifications.dismiss(z.uuid().parse(id))); }
  @Post(':id/approve') @HttpCode(200) async approve(@Param('id') id: string): Promise<object> { return apiSuccess(await this.applications.approveNotification(z.uuid().parse(id))); }
}

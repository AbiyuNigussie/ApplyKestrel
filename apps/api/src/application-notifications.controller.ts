import { Body, Controller, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { apiSuccess } from '@applykestrel/shared';
import { z } from 'zod';
import { ApiKeyGuard } from './api-key.guard.js';
import { ApplicationNotificationsService } from './application-notifications.service.js';

const leaseSchema = z.object({ leaseToken: z.string().min(20), externalMessageId: z.string().min(1).max(300).optional() }).strict();
const failSchema = z.object({ leaseToken: z.string().min(20), error: z.string().min(1).max(2000) }).strict();

@Controller('agent/application-notifications')
@UseGuards(ApiKeyGuard)
export class ApplicationNotificationsController {
  public constructor(@Inject(ApplicationNotificationsService) private readonly notifications: ApplicationNotificationsService) {}
  @Post('claim') @HttpCode(200) async claim(): Promise<object> { return apiSuccess(await this.notifications.claim()); }
  @Post(':id/complete') @HttpCode(200) async complete(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = leaseSchema.parse(body); return apiSuccess(await this.notifications.complete(z.uuid().parse(id), input.leaseToken, input.externalMessageId)); }
  @Post(':id/fail') @HttpCode(200) async fail(@Param('id') id: string, @Body() body: unknown): Promise<object> { const input = failSchema.parse(body); return apiSuccess(await this.notifications.fail(z.uuid().parse(id), input.leaseToken, input.error)); }
}

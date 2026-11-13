import { ConflictException, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { PrismaService } from '@applykestrel/database';
import { apiSuccess, paginationSchema } from '@applykestrel/shared';
import { z } from 'zod';
import { ApiKeyGuard } from './api-key.guard.js';
import { readApiConfig } from './config.js';
import { WebhookQueue } from './webhook.queue.js';

const listSchema = paginationSchema.extend({
  status: z.enum(['PENDING', 'DELIVERING', 'DELIVERED', 'FAILED']).optional(),
  eventType: z.enum(['cycle.completed', 'preparation.requested', 'application.prepared']).optional(),
});

@Controller('webhooks')
@UseGuards(ApiKeyGuard)
export class WebhooksController {
  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WebhookQueue) private readonly webhooks: WebhookQueue,
  ) {}

  @Get()
  async list(@Query() query: Record<string, unknown>): Promise<object> {
    const input = listSchema.parse(query);
    const where = { ...(input.status ? { status: input.status } : {}), ...(input.eventType ? { eventType: input.eventType } : {}) };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.webhookDelivery.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (input.page - 1) * input.pageSize, take: input.pageSize }),
      this.prisma.webhookDelivery.count({ where }),
    ]);
    return apiSuccess(items, { page: input.page, pageSize: input.pageSize, total, totalPages: Math.ceil(total / input.pageSize) });
  }

  @Post(':id/retry')
  @HttpCode(200)
  async retry(@Param('id') id: string): Promise<object> {
    if (!readApiConfig().OPENCLAW_WEBHOOK_URL) throw new ServiceUnavailableException('OpenClaw webhook delivery is disabled');
    const delivery = await this.prisma.webhookDelivery.findUnique({ where: { id: z.uuid().parse(id) } });
    if (!delivery) throw new NotFoundException('Webhook delivery not found');
    if (delivery.status === 'DELIVERED') throw new ConflictException('Webhook was already delivered');
    if (delivery.status === 'DELIVERING') throw new ConflictException('Webhook delivery is currently in progress');
    const reset = await this.prisma.webhookDelivery.updateMany({ where: { id: delivery.id, status: { in: ['PENDING', 'FAILED'] } }, data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), deliveredAt: null, responseStatus: null, lastError: null } });
    if (reset.count !== 1) throw new ConflictException('Webhook delivery state changed; retry the request');
    await this.webhooks.enqueue(delivery.id);
    const retried = await this.prisma.webhookDelivery.findUniqueOrThrow({ where: { id: delivery.id } });
    return apiSuccess(retried);
  }
}

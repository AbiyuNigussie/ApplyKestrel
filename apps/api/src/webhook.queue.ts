import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { WebhookJobData } from '@applykestrel/orchestration';
import { errorMessage, redisConnectionFromUrl } from '@applykestrel/shared';
import { readApiConfig } from './config.js';

@Injectable()
export class WebhookQueue extends Queue<WebhookJobData> implements OnModuleDestroy {
  private readonly logger = new Logger(WebhookQueue.name);

  public constructor() {
    super('openclaw-webhook', { connection: redisConnectionFromUrl(process.env.REDIS_URL ?? 'redis://localhost:6379') });
  }

  async enqueue(deliveryId: string): Promise<void> {
    if (!readApiConfig().OPENCLAW_WEBHOOK_URL) return;
    try {
      await this.add('deliver', { kind: 'delivery', deliveryId }, {
        jobId: `webhook-${deliveryId}-${String(Date.now())}`,
        removeOnComplete: 500,
        removeOnFail: 500,
      });
    } catch (error) {
      this.logger.warn({ message: 'Immediate webhook enqueue failed; reconciler will recover it', deliveryId, error: errorMessage(error) });
    }
  }

  async onModuleDestroy(): Promise<void> { await this.close(); }
}

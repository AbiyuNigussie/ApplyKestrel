import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import type { WebhookJobData } from '@applykestrel/orchestration';
import { redisConnectionFromUrl } from '@applykestrel/shared';

@Injectable()
export class WebhookQueue extends Queue<WebhookJobData> implements OnModuleDestroy {
  public constructor() {
    super('openclaw-webhook', { connection: redisConnectionFromUrl(process.env.REDIS_URL ?? 'redis://localhost:6379') });
  }

  async enqueue(deliveryId: string): Promise<void> {
    await this.add('deliver', { kind: 'delivery', deliveryId }, {
      jobId: `webhook-${deliveryId}-${String(Date.now())}`,
      removeOnComplete: 500,
      removeOnFail: 500,
    });
  }

  async onModuleDestroy(): Promise<void> { await this.close(); }
}

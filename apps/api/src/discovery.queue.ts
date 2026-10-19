import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { redisConnectionFromUrl } from '@applykestrel/shared';

@Injectable()
export class DiscoveryQueue extends Queue implements OnModuleDestroy {
  public constructor() {
    super('job-discovery', { connection: redisConnectionFromUrl(process.env.REDIS_URL ?? 'redis://localhost:6379') });
  }
  async onModuleDestroy(): Promise<void> { await this.close(); }
}

import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { redisConnectionFromUrl } from '@applykestrel/shared';
import type { MatchingJobData } from '@applykestrel/orchestration';

@Injectable()
export class MatchingQueue extends Queue<MatchingJobData> implements OnModuleDestroy {
  public constructor() { super('job-matching', { connection: redisConnectionFromUrl(process.env.REDIS_URL ?? 'redis://localhost:6379') }); }
  async onModuleDestroy(): Promise<void> { await this.close(); }
}

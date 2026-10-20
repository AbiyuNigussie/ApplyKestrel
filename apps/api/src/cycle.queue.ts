import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { redisConnectionFromUrl } from '@applykestrel/shared';

export interface CycleJobData { executionId: string; maxPages: number; maxJobs: number }

@Injectable()
export class CycleQueue extends Queue<CycleJobData> implements OnModuleDestroy {
  public constructor() { super('job-cycle', { connection: redisConnectionFromUrl(process.env.REDIS_URL ?? 'redis://localhost:6379') }); }
  async onModuleDestroy(): Promise<void> { await this.close(); }
}

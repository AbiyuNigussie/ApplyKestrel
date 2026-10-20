import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Queue } from 'bullmq';
import { PrismaService } from '@applykestrel/database';
import { SchedulingError, scheduleDiscovery, type DiscoveryJobData } from '@applykestrel/orchestration';
import { readApiConfig } from './config.js';

export const DISCOVERY_QUEUE = Symbol('DISCOVERY_QUEUE');

@Injectable()
export class DiscoveryService {
  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DISCOVERY_QUEUE) private readonly queue: Queue<DiscoveryJobData>,
  ) {}

  async enqueue(maxPages?: number): Promise<{ executionId: string; queueJobId: string; status: string }> {
    const config = readApiConfig();
    try {
      const execution = await scheduleDiscovery(this.prisma, this.queue, {
        enabled: config.ETHIOJOBS_LIVE_ENABLED,
        baseUrl: config.ETHIOJOBS_BASE_URL,
        maxPages: Math.min(maxPages ?? config.ETHIOJOBS_MAX_PAGES, config.ETHIOJOBS_MAX_PAGES),
        dedupWindowSeconds: config.DISCOVERY_DEDUP_WINDOW_SECONDS,
      });
      return { executionId: execution.id, queueJobId: execution.queueJobId ?? '', status: execution.status };
    } catch (error) {
      if (error instanceof SchedulingError && error.code === 'SOURCE_DISABLED') throw new ServiceUnavailableException(error.message);
      throw error;
    }
  }
}

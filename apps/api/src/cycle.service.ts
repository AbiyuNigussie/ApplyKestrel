import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '@applykestrel/database';
import { CycleQueue } from './cycle.queue.js';
import { readApiConfig } from './config.js';

@Injectable()
export class CycleService {
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(CycleQueue) private readonly queue: CycleQueue) {}

  async enqueue(maxPages?: number, maxJobs?: number): Promise<object> {
    const config = readApiConfig();
    if (!config.ETHIOJOBS_LIVE_ENABLED) throw new ServiceUnavailableException('Live Ethiojobs discovery is disabled');
    const bucket = Math.floor(Date.now() / (config.CYCLE_DEDUP_WINDOW_SECONDS * 1000));
    const queueJobId = `cycle-${String(bucket)}`;
    const existing = await this.prisma.agentExecution.findUnique({ where: { queueJobId } });
    if (existing) return existing;
    let execution;
    try {
      execution = await this.prisma.agentExecution.create({ data: { operation: 'JOB_CYCLE', queueJobId, status: 'QUEUED' } });
    } catch (error) {
      const raced = await this.prisma.agentExecution.findUnique({ where: { queueJobId } });
      if (raced) return raced;
      throw error;
    }
    try {
      await this.queue.add('run-cycle', {
        executionId: execution.id,
        maxPages: Math.min(maxPages ?? config.ETHIOJOBS_MAX_PAGES, config.ETHIOJOBS_MAX_PAGES),
        maxJobs: Math.min(maxJobs ?? config.MATCH_MAX_JOBS, config.MATCH_MAX_JOBS),
      }, { jobId: queueJobId, attempts: 3, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 100, removeOnFail: 100 });
    } catch (error) {
      await this.prisma.agentExecution.update({ where: { id: execution.id }, data: { status: 'FAILED', completedAt: new Date(), errorCode: 'QUEUE_ERROR' } });
      throw error;
    }
    return execution;
  }
}

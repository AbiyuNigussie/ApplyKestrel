import { ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Queue } from 'bullmq';
import { PrismaService } from '@applykestrel/database';
import { readApiConfig } from './config.js';

export const DISCOVERY_QUEUE = Symbol('DISCOVERY_QUEUE');

@Injectable()
export class DiscoveryService {
  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DISCOVERY_QUEUE) private readonly queue: Queue,
  ) {}

  async enqueue(maxPages?: number): Promise<{ executionId: string; queueJobId: string; status: string }> {
    const config = readApiConfig();
    if (!config.ETHIOJOBS_LIVE_ENABLED) throw new ServiceUnavailableException('Live Ethiojobs discovery is disabled');
    const effectiveMaxPages = Math.min(maxPages ?? config.ETHIOJOBS_MAX_PAGES, config.ETHIOJOBS_MAX_PAGES);
    const bucket = Math.floor(Date.now() / (config.DISCOVERY_DEDUP_WINDOW_SECONDS * 1000));
    const queueJobId = `ethiojobs-${String(bucket)}`;
    const existing = await this.prisma.agentExecution.findUnique({ where: { queueJobId } });
    if (existing) return { executionId: existing.id, queueJobId, status: existing.status };

    const source = await this.prisma.jobSource.upsert({
      where: { key: 'ethiojobs' },
      create: { key: 'ethiojobs', name: 'Ethiojobs', baseUrl: config.ETHIOJOBS_BASE_URL, enabled: true },
      update: { baseUrl: config.ETHIOJOBS_BASE_URL, enabled: true },
    });
    let execution;
    try {
      execution = await this.prisma.agentExecution.create({
        data: { sourceId: source.id, operation: 'JOB_DISCOVERY', queueJobId, status: 'QUEUED' },
      });
    } catch {
      const raced = await this.prisma.agentExecution.findUnique({ where: { queueJobId } });
      if (!raced) throw new ConflictException('A discovery run is already being created');
      return { executionId: raced.id, queueJobId, status: raced.status };
    }
    try {
      await this.queue.add('discover-source', { executionId: execution.id, maxPages: effectiveMaxPages }, {
        jobId: queueJobId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      });
    } catch (error) {
      await this.prisma.agentExecution.update({
        where: { id: execution.id },
        data: { status: 'FAILED', completedAt: new Date(), errorCode: 'QUEUE_ERROR' },
      });
      throw error;
    }
    return { executionId: execution.id, queueJobId, status: execution.status };
  }
}

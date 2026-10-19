import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { UnrecoverableError, Worker, type Job as QueueJob } from 'bullmq';
import { Prisma, PrismaService } from '@applykestrel/database';
import { jobDedupeKey, SourceError, type JobSourceAdapter, type NormalizedJob } from '@applykestrel/core';
import { EthiojobsAdapter } from '@applykestrel/ethiojobs';
import { canonicalizeUrl, errorMessage, redisConnectionFromUrl, sha256 } from '@applykestrel/shared';
import { readWorkerConfig } from './config.js';

interface DiscoveryJobData { executionId: string; maxPages: number }

@Injectable()
export class DiscoveryProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DiscoveryProcessor.name);
  private worker?: Worker<DiscoveryJobData>;
  private adapter?: JobSourceAdapter;
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    const config = readWorkerConfig();
    this.adapter = new EthiojobsAdapter({
      enabled: config.ETHIOJOBS_LIVE_ENABLED,
      baseUrl: config.ETHIOJOBS_BASE_URL,
      categoryPath: config.ETHIOJOBS_CATEGORY_PATH,
      userAgent: config.ETHIOJOBS_USER_AGENT,
      timeoutMs: config.ETHIOJOBS_REQUEST_TIMEOUT_MS,
      minDelayMs: config.ETHIOJOBS_MIN_DELAY_MS,
      maxRetries: config.ETHIOJOBS_MAX_RETRIES,
    });
    this.worker = new Worker('job-discovery', (job) => this.process(job), {
      connection: redisConnectionFromUrl(config.REDIS_URL),
      concurrency: 1,
    });
    this.worker.on('failed', (job, error) => {
      this.logger.error({ message: 'Discovery job failed', queueJobId: job?.id, error: errorMessage(error) });
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.adapter?.close?.();
  }

  private async process(queueJob: QueueJob<DiscoveryJobData>): Promise<void> {
    const startedAt = new Date();
    const { executionId, maxPages } = queueJob.data;
    await this.prisma.agentExecution.update({
      where: { id: executionId },
      data: { status: 'RUNNING', startedAt, completedAt: null, errorCode: null, errorDetails: Prisma.JsonNull },
    });
    const execution = await this.prisma.agentExecution.findUniqueOrThrow({ where: { id: executionId }, include: { source: true } });
    if (!execution.source || !this.adapter) throw new Error('Discovery execution has no source adapter');
    const stats = { discovered: 0, created: 0, updated: 0, expired: 0, snapshots: 0 };
    try {
      for await (const reference of this.adapter.discoverJobs({ maxPages })) {
        const details = await this.adapter.getJobDetails(reference);
        const result = await this.persistJob(execution.source.id, executionId, details, startedAt);
        stats.discovered += 1;
        stats.created += result.created ? 1 : 0;
        stats.updated += result.created ? 0 : 1;
        stats.expired += result.expired ? 1 : 0;
        stats.snapshots += result.snapshotCreated ? 1 : 0;
      }
      await this.prisma.job.updateMany({
        where: { sourceId: execution.source.id, lastSeenAt: { lt: startedAt }, status: { in: ['ACTIVE', 'UNKNOWN'] } },
        data: { missedRuns: { increment: 1 } },
      });
      await this.prisma.job.updateMany({
        where: { sourceId: execution.source.id, lastSeenAt: { lt: startedAt }, missedRuns: { gte: 3 }, status: { in: ['ACTIVE', 'UNKNOWN'] } },
        data: { status: 'REMOVED' },
      });
      await this.prisma.$transaction([
        this.prisma.agentExecution.update({ where: { id: executionId }, data: { status: 'SUCCEEDED', completedAt: new Date(), stats } }),
        this.prisma.jobSource.update({ where: { id: execution.source.id }, data: { lastCompletedAt: new Date() } }),
      ]);
      this.logger.log({ message: 'Discovery completed', executionId, stats });
    } catch (error) {
      const sourceError = error instanceof SourceError ? error : undefined;
      await this.prisma.agentExecution.update({
        where: { id: executionId },
        data: {
          status: sourceError && !sourceError.retryable ? 'BLOCKED' : 'FAILED',
          completedAt: new Date(),
          errorCode: sourceError?.code ?? 'DISCOVERY_FAILED',
          errorDetails: { message: errorMessage(error) },
          stats,
        },
      });
      if (sourceError && !sourceError.retryable) throw new UnrecoverableError(errorMessage(error));
      throw error;
    }
  }

  private async persistJob(sourceId: string, executionId: string, job: NormalizedJob, seenAt: Date): Promise<{ created: boolean; expired: boolean; snapshotCreated: boolean }> {
    const canonicalUrl = canonicalizeUrl(job.canonicalUrl);
    const dedupeKey = jobDedupeKey(job.externalId, canonicalUrl);
    const normalized = JSON.stringify({ ...job, raw: undefined });
    const contentHash = sha256(normalized);
    const rawPayload = job.raw as unknown as Prisma.InputJsonValue;
    const expired = job.explicitlyExpired || (job.expiresAt !== undefined && job.expiresAt.getTime() < Date.now());
    return this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.job.findUnique({ where: { sourceId_dedupeKey: { sourceId, dedupeKey } } });
      const data = {
        externalId: job.externalId ?? null,
        canonicalUrl,
        applicationUrl: job.applicationUrl ?? null,
        applicationEmail: job.applicationEmail ?? null,
        applicationMethod: job.applicationMethod,
        title: job.title,
        company: job.company ?? null,
        location: job.location ?? null,
        employmentType: job.employmentType ?? null,
        workplaceType: job.workplaceType ?? null,
        categories: job.categories,
        description: job.description,
        requirements: job.requirements ?? null,
        salaryText: job.salaryText ?? null,
        publishedAt: job.publishedAt ?? null,
        expiresAt: job.expiresAt ?? null,
        lastSeenAt: seenAt,
        missedRuns: 0,
        status: expired ? 'EXPIRED' as const : 'ACTIVE' as const,
        contentHash,
      };
      const persisted = await transaction.job.upsert({
        where: { sourceId_dedupeKey: { sourceId, dedupeKey } },
        create: { sourceId, dedupeKey, firstDiscoveredAt: seenAt, ...data },
        update: data,
      });
      const snapshots = await transaction.jobSnapshot.createMany({
        data: [{ jobId: persisted.id, executionId, contentHash: sha256(JSON.stringify(job.raw)), rawPayload }],
        skipDuplicates: true,
      });
      return { created: existing === null, expired, snapshotCreated: snapshots.count === 1 };
    });
  }
}

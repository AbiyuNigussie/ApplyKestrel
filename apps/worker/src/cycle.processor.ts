import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, UnrecoverableError, Worker, type Job as QueueJob } from 'bullmq';
import { Prisma, PrismaService, type ExecutionStatus } from '@applykestrel/database';
import { SchedulingError, scheduleDiscovery, scheduleMatching, type DiscoveryJobData, type MatchingJobData } from '@applykestrel/orchestration';
import { errorMessage, redisConnectionFromUrl } from '@applykestrel/shared';
import { readWorkerConfig } from './config.js';
import { WebhookQueue } from './webhook.queue.js';

interface CycleJobData { executionId: string; maxPages: number; maxJobs: number }
const terminalStatuses: ReadonlySet<ExecutionStatus> = new Set(['SUCCEEDED', 'FAILED', 'BLOCKED', 'DEFERRED']);
const delay = async (milliseconds: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, milliseconds); });

@Injectable()
export class CycleProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CycleProcessor.name);
  private worker?: Worker<CycleJobData>;
  private discoveryQueue?: Queue<DiscoveryJobData>;
  private matchingQueue?: Queue<MatchingJobData>;
  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WebhookQueue) private readonly webhooks: WebhookQueue,
  ) {}

  onModuleInit(): void {
    const connection = redisConnectionFromUrl(readWorkerConfig().REDIS_URL);
    this.discoveryQueue = new Queue('job-discovery', { connection });
    this.matchingQueue = new Queue('job-matching', { connection });
    this.worker = new Worker('job-cycle', (job) => this.process(job), { connection, concurrency: 1 });
    this.worker.on('failed', (job, error) => { this.logger.error({ message: 'Cycle job failed', queueJobId: job?.id, error: errorMessage(error) }); });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.discoveryQueue?.close();
    await this.matchingQueue?.close();
  }

  private async process(job: QueueJob<CycleJobData>): Promise<void> {
    const config = readWorkerConfig();
    const { executionId, maxPages, maxJobs } = job.data;
    const stats: Record<string, unknown> = { phase: 'DISCOVERY', candidateCount: 0, matchingExecutions: [] };
    await this.prisma.agentExecution.update({ where: { id: executionId }, data: { status: 'RUNNING', startedAt: new Date(), completedAt: null, errorCode: null, errorDetails: Prisma.JsonNull, stats: stats as Prisma.InputJsonValue } });
    try {
      if (!this.discoveryQueue || !this.matchingQueue) throw new Error('Cycle queues are unavailable');
      const discovery = await scheduleDiscovery(this.prisma, this.discoveryQueue, {
        enabled: config.ETHIOJOBS_LIVE_ENABLED,
        baseUrl: config.ETHIOJOBS_BASE_URL,
        maxPages,
        dedupWindowSeconds: config.DISCOVERY_DEDUP_WINDOW_SECONDS,
      });
      stats.discoveryExecutionId = discovery.id;
      await this.updateStats(executionId, stats);
      const completedDiscovery = await this.waitForExecutions([discovery.id], config.CYCLE_TIMEOUT_MS);
      const discoveryResult = completedDiscovery[0];
      if (!discoveryResult || discoveryResult.status !== 'SUCCEEDED') {
        const status = discoveryResult?.status === 'BLOCKED' ? 'BLOCKED' : 'FAILED';
        await this.finish(executionId, status, stats, 'DISCOVERY_NOT_SUCCEEDED', discoveryResult?.errorDetails ?? { message: 'Discovery did not succeed' });
        return;
      }

      stats.phase = 'MATCHING';
      stats.discovery = discoveryResult.stats;
      const candidates = await this.prisma.candidate.findMany({ where: { active: true }, select: { id: true } });
      stats.candidateCount = candidates.length;
      const matchingExecutions: string[] = [];
      for (const candidate of candidates) {
        const execution = await scheduleMatching(this.prisma, this.matchingQueue, candidate.id, { maxJobs, dedupWindowSeconds: config.MATCH_DEDUP_WINDOW_SECONDS });
        matchingExecutions.push(execution.id);
      }
      stats.matchingExecutions = matchingExecutions;
      await this.updateStats(executionId, stats);
      const results = await this.waitForExecutions(matchingExecutions, config.CYCLE_TIMEOUT_MS);
      stats.phase = 'COMPLETE';
      stats.matching = this.aggregateMatching(results);
      const failed = results.find((result) => result.status === 'FAILED' || result.status === 'BLOCKED');
      if (failed) {
        await this.finish(executionId, 'FAILED', stats, 'MATCHING_NOT_SUCCEEDED', { executionId: failed.id, status: failed.status });
        return;
      }
      await this.finish(executionId, 'SUCCEEDED', stats);
      this.logger.log({ message: 'Discovery and deterministic matching cycle completed', executionId, stats });
    } catch (error) {
      const blocked = error instanceof SchedulingError && error.code === 'SOURCE_DISABLED';
      const finalAttempt = blocked || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await this.finish(executionId, blocked ? 'BLOCKED' : 'FAILED', stats, error instanceof SchedulingError ? error.code : 'CYCLE_FAILED', { message: errorMessage(error) }, finalAttempt);
      if (blocked) throw new UnrecoverableError(errorMessage(error));
      throw error;
    }
  }

  private async waitForExecutions(ids: string[], timeoutMs: number) {
    if (ids.length === 0) return [];
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const executions = await this.prisma.agentExecution.findMany({ where: { id: { in: ids } } });
      if (executions.length === ids.length && executions.every((execution) => terminalStatuses.has(execution.status))) return executions;
      await delay(1000);
    }
    throw new Error(`Cycle timed out waiting for ${String(ids.length)} execution(s)`);
  }

  private aggregateMatching(results: Awaited<ReturnType<CycleProcessor['waitForExecutions']>>): Record<string, number> {
    const totals = { eligible: 0, skipped: 0, previouslyExcluded: 0, cached: 0, notificationsCreated: 0, succeeded: 0, deferred: 0, failed: 0 };
    for (const result of results) {
      if (result.status === 'SUCCEEDED') totals.succeeded += 1;
      else if (result.status === 'DEFERRED') totals.deferred += 1;
      else totals.failed += 1;
      const child = result.stats && typeof result.stats === 'object' && !Array.isArray(result.stats) ? result.stats as Record<string, unknown> : {};
      for (const key of ['eligible', 'skipped', 'previouslyExcluded', 'cached', 'notificationsCreated'] as const) {
        if (typeof child[key] === 'number') totals[key] += child[key];
      }
    }
    return totals;
  }

  private async updateStats(id: string, stats: Record<string, unknown>): Promise<void> {
    await this.prisma.agentExecution.update({ where: { id }, data: { stats: stats as Prisma.InputJsonValue } });
  }

  private async finish(id: string, status: ExecutionStatus, stats: Record<string, unknown>, errorCode?: string, errorDetails?: unknown, notifyWebhook = true): Promise<void> {
    const webhookEnabled = notifyWebhook && Boolean(readWorkerConfig().OPENCLAW_WEBHOOK_URL);
    const deliveryId = await this.prisma.$transaction(async (tx) => {
      await tx.agentExecution.update({ where: { id }, data: {
        status,
        completedAt: new Date(),
        stats: stats as Prisma.InputJsonValue,
        errorCode: errorCode ?? null,
        errorDetails: errorDetails == null ? Prisma.JsonNull : errorDetails as Prisma.InputJsonValue,
      } });
      if (!webhookEnabled) return null;
      const delivery = await tx.webhookDelivery.upsert({
        where: { eventType_aggregateId: { eventType: 'cycle.completed', aggregateId: id } },
        create: { eventType: 'cycle.completed', aggregateId: id, payload: { status, errorCode: errorCode ?? null } },
        update: { payload: { status, errorCode: errorCode ?? null } },
        select: { id: true },
      });
      return delivery.id;
    });
    if (deliveryId) {
      try { await this.webhooks.enqueue(deliveryId); }
      catch (error) { this.logger.warn({ message: 'Immediate webhook enqueue failed; reconciler will recover it', deliveryId, error: errorMessage(error) }); }
    }
  }
}

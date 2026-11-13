import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Worker, type Job as QueueJob } from 'bullmq';
import { PrismaService } from '@applykestrel/database';
import {
  buildOpenClawHookPayload,
  isRetryableWebhookStatus,
  postOpenClawWebhook,
  webhookRetryDelay,
  type OpenClawWebhookEvent,
  type WebhookJobData,
} from '@applykestrel/orchestration';
import { errorMessage, redisConnectionFromUrl } from '@applykestrel/shared';
import { readWorkerConfig } from './config.js';
import { WebhookQueue } from './webhook.queue.js';

const supportedEvents: ReadonlySet<string> = new Set(['cycle.completed', 'preparation.requested', 'application.prepared', 'submission.requested', 'submission.awaiting_confirmation', 'submission.confirmed', 'submission.completed']);

@Injectable()
export class WebhookProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookProcessor.name);
  private worker?: Worker<WebhookJobData>;

  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WebhookQueue) private readonly queue: WebhookQueue,
  ) {}

  async onModuleInit(): Promise<void> {
    const config = readWorkerConfig();
    if (!config.OPENCLAW_WEBHOOK_URL) {
      this.logger.log('OpenClaw webhook delivery is disabled');
      return;
    }
    this.worker = new Worker('openclaw-webhook', (job) => this.process(job), {
      connection: redisConnectionFromUrl(config.REDIS_URL),
      concurrency: 4,
    });
    this.worker.on('failed', (job, error) => {
      this.logger.error({ message: 'Webhook queue job failed', queueJobId: job?.id, error: errorMessage(error) });
    });
    await this.queue.upsertJobScheduler('openclaw-webhook-reconcile', { every: config.OPENCLAW_WEBHOOK_RECONCILE_MS }, {
      name: 'reconcile',
      data: { kind: 'reconcile' },
      opts: { removeOnComplete: 20, removeOnFail: 20 },
    });
  }

  async onModuleDestroy(): Promise<void> { await this.worker?.close(); }

  private async process(job: QueueJob<WebhookJobData>): Promise<void> {
    if (job.data.kind === 'reconcile') await this.reconcile();
    else await this.dispatch(job.data.deliveryId);
  }

  private async reconcile(): Promise<void> {
    const config = readWorkerConfig();
    const staleBefore = new Date(Date.now() - Math.max(config.OPENCLAW_WEBHOOK_TIMEOUT_MS * 2, 30_000));
    await this.prisma.webhookDelivery.updateMany({
      where: { status: 'DELIVERING', lastAttemptAt: { lt: staleBefore } },
      data: { status: 'PENDING', nextAttemptAt: new Date(), lastError: 'Recovered interrupted delivery' },
    });
    const pending = await this.prisma.webhookDelivery.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: new Date() } },
      select: { id: true },
      orderBy: { nextAttemptAt: 'asc' },
      take: 100,
    });
    for (const delivery of pending) await this.dispatch(delivery.id);
  }

  private async dispatch(deliveryId: string): Promise<void> {
    const config = readWorkerConfig();
    if (!config.OPENCLAW_WEBHOOK_URL || !config.OPENCLAW_WEBHOOK_TOKEN) return;
    const claimed = await this.prisma.webhookDelivery.updateMany({
      where: { id: deliveryId, status: 'PENDING', nextAttemptAt: { lte: new Date() } },
      data: { status: 'DELIVERING', attempts: { increment: 1 }, lastAttemptAt: new Date() },
    });
    if (claimed.count !== 1) return;
    const delivery = await this.prisma.webhookDelivery.findUniqueOrThrow({ where: { id: deliveryId } });
    if (!supportedEvents.has(delivery.eventType)) {
      await this.fail(delivery.id, delivery.attempts, false, `Unsupported webhook event: ${delivery.eventType}`);
      return;
    }
    const payload = buildOpenClawHookPayload(delivery.eventType as OpenClawWebhookEvent, delivery.aggregateId, config.OPENCLAW_WEBHOOK_AGENT_ID);
    try {
      const response = await postOpenClawWebhook(config.OPENCLAW_WEBHOOK_URL, config.OPENCLAW_WEBHOOK_TOKEN, payload, config.OPENCLAW_WEBHOOK_TIMEOUT_MS);
      if (response.ok) {
        await this.prisma.webhookDelivery.update({ where: { id: delivery.id }, data: { status: 'DELIVERED', deliveredAt: new Date(), responseStatus: response.status, lastError: null } });
        this.logger.log({ message: 'OpenClaw webhook accepted', deliveryId: delivery.id, eventType: delivery.eventType, responseStatus: response.status });
        return;
      }
      await this.fail(delivery.id, delivery.attempts, isRetryableWebhookStatus(response.status), `OpenClaw returned HTTP ${String(response.status)}`, response.status);
    } catch (error) {
      await this.fail(delivery.id, delivery.attempts, true, errorMessage(error));
    }
  }

  private async fail(deliveryId: string, attempts: number, retryable: boolean, message: string, responseStatus?: number): Promise<void> {
    const config = readWorkerConfig();
    const retry = retryable && attempts < config.OPENCLAW_WEBHOOK_MAX_ATTEMPTS;
    const delayMs = webhookRetryDelay(attempts, config.OPENCLAW_WEBHOOK_RETRY_BASE_MS);
    await this.prisma.webhookDelivery.update({ where: { id: deliveryId }, data: {
      status: retry ? 'PENDING' : 'FAILED',
      nextAttemptAt: retry ? new Date(Date.now() + delayMs) : new Date(),
      lastError: message.slice(0, 2000),
      responseStatus: responseStatus ?? null,
    } });
    this.logger.warn({ message: retry ? 'OpenClaw webhook delivery deferred' : 'OpenClaw webhook delivery failed', deliveryId, attempts, retryable: retry, responseStatus });
  }
}

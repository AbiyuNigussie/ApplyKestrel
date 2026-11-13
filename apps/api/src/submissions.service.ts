import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService } from '@applykestrel/database';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { submissionPreviewSchema, type SubmissionCompletion } from '@applykestrel/applications';
import { sha256 } from '@applykestrel/shared';
import { CandidateCryptoService } from './candidate-crypto.service.js';
import { readApiConfig } from './config.js';
import { WebhookQueue } from './webhook.queue.js';

const secureEquals = (left: string, right: string): boolean => {
  const a = Buffer.from(left); const b = Buffer.from(right); return a.length === b.length && timingSafeEqual(a, b);
};

type Tx = Prisma.TransactionClient;

@Injectable()
export class SubmissionsService {
  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CandidateCryptoService) private readonly crypto: CandidateCryptoService,
    @Inject(WebhookQueue) private readonly webhooks: Pick<WebhookQueue, 'enqueue'>,
  ) {}

  async request(applicationId: string): Promise<object> {
    const application = await this.prisma.application.findUnique({ where: { id: applicationId }, include: { candidate: true, job: true, artifacts: true } });
    if (!application) throw new NotFoundException('Application not found');
    if (application.status !== 'PREPARED' || !application.reviewedAt) throw new ConflictException('Prepared application must be accepted before submission');
    if (application.job.status !== 'ACTIVE' || (application.job.expiresAt && application.job.expiresAt < new Date())) throw new ConflictException('Job is no longer active');
    if (application.method === 'UNKNOWN') throw new ConflictException('Unknown application method requires review');
    const existing = await this.prisma.applicationAttempt.findFirst({ where: { applicationId, submissionStatus: { notIn: ['FAILED', 'CANCELLED'] } }, orderBy: { attemptNumber: 'desc' } });
    if (existing) return existing;
    const target = application.candidate.telegramTarget ?? readApiConfig().OPENCLAW_TELEGRAM_TARGET;
    if (!target) throw new ConflictException('No Telegram target is configured for submission confirmation');
    const count = await this.prisma.applicationAttempt.count({ where: { applicationId } });
    const result = await this.prisma.$transaction(async (tx) => {
      const attempt = await tx.applicationAttempt.create({ data: { applicationId, attemptNumber: count + 1, idempotencyKey: `submission:${applicationId}:${String(count + 1)}`, status: 'PREPARED', submissionStatus: 'PENDING', phase: 'PREPARE' } });
      const delivery = await this.upsertWebhook(tx, 'submission.requested', attempt.id, { applicationId });
      return { attempt, deliveryId: delivery?.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (result.deliveryId) await this.webhooks.enqueue(result.deliveryId);
    return result.attempt;
  }

  async list(applicationId: string): Promise<object[]> {
    return this.prisma.applicationAttempt.findMany({ where: { applicationId }, orderBy: { attemptNumber: 'desc' }, include: { notifications: { orderBy: { createdAt: 'desc' } } } });
  }

  async claim(): Promise<object | null> {
    const config = readApiConfig(); const now = new Date(); const token = randomBytes(32).toString('base64url'); const tokenHash = sha256(token); const leaseExpiresAt = new Date(now.getTime() + config.SUBMISSION_LEASE_SECONDS * 1000);
    const attempt = await this.prisma.$transaction(async (tx) => {
      await tx.applicationAttempt.updateMany({ where: { submissionStatus: 'CLAIMED', leaseExpiresAt: { lt: now }, phase: 'PREPARE', attempts: { lt: config.SUBMISSION_MAX_ATTEMPTS } }, data: { submissionStatus: 'PENDING', leaseTokenHash: null, leaseExpiresAt: null } });
      await tx.applicationAttempt.updateMany({ where: { submissionStatus: 'CLAIMED', leaseExpiresAt: { lt: now }, phase: 'EXECUTE' }, data: { submissionStatus: 'NEEDS_REVIEW', lastError: 'Execution lease expired; external outcome may be uncertain', leaseTokenHash: null, leaseExpiresAt: null } });
      const next = await tx.applicationAttempt.findFirst({ where: { OR: [{ submissionStatus: 'PENDING', phase: 'PREPARE' }, { submissionStatus: 'CONFIRMED', phase: 'EXECUTE' }], attempts: { lt: config.SUBMISSION_MAX_ATTEMPTS } }, orderBy: { startedAt: 'asc' }, include: { application: { include: { job: true, candidate: { select: { displayName: true } } } } } });
      if (!next) return null;
      const claimed = await tx.applicationAttempt.updateMany({ where: { id: next.id, submissionStatus: next.submissionStatus }, data: { submissionStatus: 'CLAIMED', status: next.phase === 'EXECUTE' ? 'SUBMITTING' : 'PREPARED', attempts: { increment: 1 }, leaseTokenHash: tokenHash, leaseExpiresAt } });
      return claimed.count === 1 ? next : null;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (!attempt) return null;
    return { attemptId: attempt.id, applicationId: attempt.applicationId, phase: attempt.phase, method: attempt.application.method, leaseToken: token, leaseExpiresAt, candidate: attempt.application.candidate, job: { title: attempt.application.job.title, company: attempt.application.job.company } };
  }

  async context(id: string, token: string): Promise<object> {
    const attempt = await this.validLease(id, token);
    const application = attempt.application; const candidate = application.candidate; const job = application.job;
    const personalInfo = candidate.personalInfoEncrypted ? this.crypto.decrypt(candidate.personalInfoEncrypted) : null;
    return {
      attemptId: id, applicationId: application.id, phase: attempt.phase, submissionKey: attempt.idempotencyKey, method: application.method,
      candidate: { displayName: candidate.displayName, personalInfo, skills: candidate.skills, experience: candidate.experience, education: candidate.education },
      job: { title: job.title, company: job.company, applicationEmail: job.applicationEmail, applicationUrl: job.applicationUrl, canonicalUrl: job.canonicalUrl, description: job.description, requirements: job.requirements },
      artifacts: application.artifacts.map((artifact) => ({ id: artifact.id, type: artifact.type, format: artifact.format, content: artifact.content, contentHash: artifact.contentHash })),
      preview: attempt.preview, answers: attempt.answers,
      constraints: { requireFinalTelegramConfirmation: true, neverBypassCaptchaOrAuthentication: true, neverInventAnswers: true, uncertainOutcomeMustNeedReview: true },
    };
  }

  async savePreview(id: string, token: string, value: unknown): Promise<object> {
    const preview = submissionPreviewSchema.parse(value); const attempt = await this.validLease(id, token); const application = attempt.application;
    if (attempt.phase !== 'PREPARE') throw new ConflictException('Only preparation leases can save a preview');
    if (preview.method !== application.method) throw new ConflictException('Submission method does not match the application');
    if (preview.email && !application.job.applicationEmail) throw new ConflictException('The source did not provide a verified application email');
    if (preview.email && preview.email.to.toLowerCase() !== application.job.applicationEmail?.toLowerCase()) throw new ConflictException('Email recipient does not match the discovered application email');
    const expectedFormUrl = application.job.applicationUrl ?? application.job.canonicalUrl;
    if (preview.form && preview.form.url !== expectedFormUrl) throw new ConflictException('Form URL does not match the discovered application URL');
    if (preview.email) {
      const count = await this.prisma.applicationArtifact.count({ where: { applicationId: application.id, id: { in: preview.email.attachmentArtifactIds }, format: 'pdf-base64' } });
      if (count !== preview.email.attachmentArtifactIds.length) throw new ConflictException('Preview references an artifact from another application');
    }
    const target = application.candidate.telegramTarget ?? readApiConfig().OPENCLAW_TELEGRAM_TARGET;
    if (!target) throw new ConflictException('No Telegram target is configured');
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.applicationAttempt.update({ where: { id }, data: { submissionStatus: 'AWAITING_CONFIRMATION', preview, leaseTokenHash: null, leaseExpiresAt: null } });
      await tx.submissionNotification.upsert({ where: { attemptId_kind_channel: { attemptId: id, kind: 'PREVIEW', channel: 'telegram' } }, create: { applicationId: application.id, attemptId: id, kind: 'PREVIEW', target }, update: { status: 'PENDING', target, attempts: 0, lastError: null } });
      const delivery = await this.upsertWebhook(tx, 'submission.awaiting_confirmation', id, { applicationId: application.id });
      return { updated, deliveryId: delivery?.id };
    });
    if (result.deliveryId) await this.webhooks.enqueue(result.deliveryId);
    return result.updated;
  }

  async needsInput(id: string, token: string, questions: string[]): Promise<object> {
    const attempt = await this.validLease(id, token); const target = attempt.application.candidate.telegramTarget ?? readApiConfig().OPENCLAW_TELEGRAM_TARGET;
    if (!target) throw new ConflictException('No Telegram target is configured');
    const deliveryId = await this.prisma.$transaction(async (tx) => {
      await tx.applicationAttempt.update({ where: { id }, data: { submissionStatus: 'AWAITING_INPUT', preview: { questions }, leaseTokenHash: null, leaseExpiresAt: null } });
      await tx.submissionNotification.upsert({ where: { attemptId_kind_channel: { attemptId: id, kind: 'INPUT_REQUIRED', channel: 'telegram' } }, create: { applicationId: attempt.applicationId, attemptId: id, kind: 'INPUT_REQUIRED', target }, update: { status: 'PENDING', target, attempts: 0, lastError: null } });
      return (await this.upsertWebhook(tx, 'submission.awaiting_confirmation', id, { applicationId: attempt.applicationId, inputRequired: true }))?.id;
    });
    if (deliveryId) await this.webhooks.enqueue(deliveryId);
    return { attemptId: id, status: 'AWAITING_INPUT', questions };
  }

  async answer(id: string, answers: Record<string, string>): Promise<object> {
    const attempt = await this.prisma.applicationAttempt.findUnique({ where: { id } });
    if (!attempt) throw new NotFoundException('Submission attempt not found');
    if (attempt.submissionStatus !== 'AWAITING_INPUT') throw new ConflictException('Submission is not awaiting input');
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.applicationAttempt.update({ where: { id }, data: { answers, submissionStatus: 'PENDING', phase: 'PREPARE' } });
      const delivery = await this.upsertWebhook(tx, 'submission.requested', id, { applicationId: attempt.applicationId, resumed: true });
      return { updated, deliveryId: delivery?.id };
    });
    if (result.deliveryId) await this.webhooks.enqueue(result.deliveryId);
    return result.updated;
  }

  async confirm(id: string): Promise<object> {
    const attempt = await this.prisma.applicationAttempt.findUnique({ where: { id } });
    if (!attempt) throw new NotFoundException('Submission attempt not found');
    if (attempt.submissionStatus === 'CONFIRMED' || attempt.submissionStatus === 'SUBMITTED') return attempt;
    if (attempt.submissionStatus !== 'AWAITING_CONFIRMATION') throw new ConflictException('Submission preview is not awaiting confirmation');
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.applicationAttempt.update({ where: { id }, data: { submissionStatus: 'CONFIRMED', phase: 'EXECUTE', confirmedAt: new Date() } });
      const delivery = await this.upsertWebhook(tx, 'submission.confirmed', id, { applicationId: attempt.applicationId });
      return { updated, deliveryId: delivery?.id };
    });
    if (result.deliveryId) await this.webhooks.enqueue(result.deliveryId);
    return result.updated;
  }

  async cancel(id: string): Promise<object> {
    const attempt = await this.prisma.applicationAttempt.findUnique({ where: { id } });
    if (!attempt) throw new NotFoundException('Submission attempt not found');
    if (attempt.submissionStatus === 'SUBMITTED') throw new ConflictException('Submitted application cannot be cancelled');
    return this.prisma.applicationAttempt.update({ where: { id }, data: { submissionStatus: 'CANCELLED', leaseTokenHash: null, leaseExpiresAt: null, completedAt: new Date() } });
  }

  async complete(id: string, token: string, completion: SubmissionCompletion): Promise<object> {
    const attempt = await this.validLease(id, token);
    if (attempt.submissionStatus === 'SUBMITTED') return attempt;
    if (attempt.phase !== 'EXECUTE' || !attempt.confirmedAt) throw new ConflictException('Final submission was not confirmed');
    const target = attempt.application.candidate.telegramTarget ?? readApiConfig().OPENCLAW_TELEGRAM_TARGET;
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.applicationAttempt.update({ where: { id }, data: { submissionStatus: 'SUBMITTED', status: 'SUBMITTED', completedAt: new Date(), externalReference: completion.externalReference, confirmation: completion.confirmation, confirmationUrl: completion.confirmationUrl ?? null, leaseExpiresAt: null, lastError: null } });
      await tx.application.update({ where: { id: attempt.applicationId }, data: { status: 'SUBMITTED', submittedAt: new Date(), submissionConfirmation: completion.confirmation, errorCode: null, errorDetails: Prisma.JsonNull } });
      if (target) await tx.submissionNotification.upsert({ where: { attemptId_kind_channel: { attemptId: id, kind: 'RESULT', channel: 'telegram' } }, create: { applicationId: attempt.applicationId, attemptId: id, kind: 'RESULT', target }, update: { status: 'PENDING', target, attempts: 0, lastError: null } });
      const delivery = await this.upsertWebhook(tx, 'submission.completed', id, { applicationId: attempt.applicationId });
      return { updated, deliveryId: delivery?.id };
    });
    if (result.deliveryId) await this.webhooks.enqueue(result.deliveryId);
    return result.updated;
  }

  async fail(id: string, token: string, error: string, uncertain: boolean): Promise<object> {
    const attempt = await this.validLease(id, token);
    const terminal = uncertain || attempt.phase === 'EXECUTE' || attempt.attempts >= readApiConfig().SUBMISSION_MAX_ATTEMPTS;
    const submissionStatus = uncertain || attempt.phase === 'EXECUTE' ? 'NEEDS_REVIEW' : (terminal ? 'FAILED' : 'PENDING');
    await this.prisma.applicationAttempt.update({ where: { id }, data: { submissionStatus, status: terminal ? 'FAILED' : 'PREPARED', lastError: error, leaseTokenHash: null, leaseExpiresAt: null, ...(terminal ? { completedAt: new Date() } : {}) } });
    if (terminal) await this.prisma.application.update({ where: { id: attempt.applicationId }, data: { status: submissionStatus === 'NEEDS_REVIEW' ? 'NEEDS_REVIEW' : 'FAILED', errorCode: 'SUBMISSION_FAILED', errorDetails: { message: error, uncertain } } });
    return { attemptId: id, status: submissionStatus, attempts: attempt.attempts };
  }

  private async validLease(id: string, token: string) {
    const attempt = await this.prisma.applicationAttempt.findUnique({ where: { id }, include: { application: { include: { candidate: { include: { skills: true, experience: true, education: true } }, job: true, artifacts: { orderBy: { createdAt: 'desc' } } } } } });
    if (!attempt) throw new NotFoundException('Submission attempt not found');
    const tokenMatches = Boolean(attempt.leaseTokenHash && secureEquals(attempt.leaseTokenHash, sha256(token)));
    if (attempt.submissionStatus === 'SUBMITTED' && tokenMatches) return attempt;
    if (attempt.submissionStatus !== 'CLAIMED' || !tokenMatches || !attempt.leaseExpiresAt || attempt.leaseExpiresAt < new Date()) throw new ConflictException('Submission lease is invalid or expired');
    return attempt;
  }

  private async upsertWebhook(tx: Tx, eventType: string, aggregateId: string, payload: Prisma.InputJsonValue) {
    if (!readApiConfig().OPENCLAW_WEBHOOK_URL) return null;
    return tx.webhookDelivery.upsert({ where: { eventType_aggregateId: { eventType, aggregateId } }, create: { eventType, aggregateId, payload }, update: { payload, status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), deliveredAt: null, lastError: null }, select: { id: true } });
  }
}

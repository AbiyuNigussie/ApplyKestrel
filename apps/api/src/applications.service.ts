import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService, type ApplicationStatus } from '@applykestrel/database';
import { generatedApplicationSchema, renderCoverLetter, renderTailoredCv, renderTextPdfBase64, selectBaseCv, validateGeneratedApplication } from '@applykestrel/applications';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { sha256 } from '@applykestrel/shared';
import { readApiConfig } from './config.js';
import { WebhookQueue } from './webhook.queue.js';

const secureEquals = (left: string, right: string): boolean => {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};
const terminalApplicationStatuses: ReadonlySet<ApplicationStatus> = new Set(['SUBMITTING', 'SUBMITTED']);

export interface PreparationClaim {
  preparationId: string;
  applicationId: string;
  leaseToken: string;
  leaseExpiresAt: Date;
  instructions: string | null;
  job: { title: string; company: string | null };
  candidate: { displayName: string };
}

@Injectable()
export class ApplicationsService {
  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(WebhookQueue) private readonly webhooks: Pick<WebhookQueue, 'enqueue'>,
  ) {}

  async approveNotification(notificationId: string): Promise<object> {
    const notification = await this.prisma.jobNotification.findUnique({ where: { id: notificationId }, include: { job: true, match: true, candidate: true } });
    if (!notification) throw new NotFoundException('Notification not found');
    if (notification.match.outcome !== 'ELIGIBLE') throw new ConflictException('Only eligible jobs can be approved');
    if (notification.job.status !== 'ACTIVE' || (notification.job.expiresAt && notification.job.expiresAt < new Date())) throw new ConflictException('Job is no longer active');
    const excluded = await this.prisma.candidateJobExclusion.findUnique({ where: { candidateId_jobId: { candidateId: notification.candidateId, jobId: notification.jobId } } });
    if (excluded) throw new ConflictException('Job was previously skipped or dismissed');
    const webhookEnabled = Boolean(readApiConfig().OPENCLAW_WEBHOOK_URL);
    const result = await this.prisma.$transaction(async (tx) => {
      let application = await tx.application.findUnique({ where: { candidateId_jobId: { candidateId: notification.candidateId, jobId: notification.jobId } } });
      if (application && terminalApplicationStatuses.has(application.status)) throw new ConflictException('Application has already entered submission');
      application = application
        ? await tx.application.update({ where: { id: application.id }, data: { status: application.status === 'PREPARED' ? 'PREPARED' : 'APPROVED', method: notification.job.applicationMethod, errorCode: null, errorDetails: Prisma.JsonNull } })
        : await tx.application.create({ data: { candidateId: notification.candidateId, jobId: notification.jobId, method: notification.job.applicationMethod, status: 'APPROVED' } });
      let preparation = await tx.applicationPreparation.findFirst({ where: { applicationId: application.id }, orderBy: { version: 'desc' } });
      if (!preparation) preparation = await tx.applicationPreparation.create({ data: { applicationId: application.id, version: 1, candidateProfileVersion: notification.candidate.profileVersion, jobContentHash: notification.job.contentHash } });
      const webhook = webhookEnabled ? await tx.webhookDelivery.upsert({
        where: { eventType_aggregateId: { eventType: 'preparation.requested', aggregateId: preparation.id } },
        create: { eventType: 'preparation.requested', aggregateId: preparation.id, payload: { applicationId: application.id } },
        update: { payload: { applicationId: application.id } },
        select: { id: true },
      }) : null;
      return { application, preparation, webhookDeliveryId: webhook?.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (result.webhookDeliveryId) await this.webhooks.enqueue(result.webhookDeliveryId);
    return { application: result.application, preparation: result.preparation };
  }

  async claimPreparation(candidateId?: string): Promise<PreparationClaim | null> {
    const config = readApiConfig(); const now = new Date(); const token = randomBytes(32).toString('base64url'); const tokenHash = sha256(token);
    const leaseExpiresAt = new Date(now.getTime() + config.PREPARATION_LEASE_SECONDS * 1000);
    const preparation = await this.prisma.$transaction(async (tx) => {
      await tx.applicationPreparation.updateMany({ where: { status: 'CLAIMED', leaseExpiresAt: { lt: now }, attempts: { lt: config.PREPARATION_MAX_ATTEMPTS } }, data: { status: 'PENDING', leaseTokenHash: null, leaseExpiresAt: null } });
      await tx.applicationPreparation.updateMany({ where: { status: 'CLAIMED', leaseExpiresAt: { lt: now }, attempts: { gte: config.PREPARATION_MAX_ATTEMPTS } }, data: { status: 'FAILED', lastError: 'Preparation lease expired too many times', leaseTokenHash: null, leaseExpiresAt: null } });
      const next = await tx.applicationPreparation.findFirst({ where: { status: 'PENDING', attempts: { lt: config.PREPARATION_MAX_ATTEMPTS }, ...(candidateId ? { application: { candidateId } } : {}) }, orderBy: { createdAt: 'asc' }, include: { application: { include: { job: { select: { title: true, company: true } }, candidate: { select: { displayName: true } } } } } });
      if (!next) return null;
      const claimed = await tx.applicationPreparation.updateMany({ where: { id: next.id, status: 'PENDING' }, data: { status: 'CLAIMED', attempts: { increment: 1 }, leaseTokenHash: tokenHash, leaseExpiresAt } });
      return claimed.count === 1 ? next : null;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (!preparation) return null;
    return { preparationId: preparation.id, applicationId: preparation.applicationId, leaseToken: token, leaseExpiresAt, instructions: preparation.instructions, job: preparation.application.job, candidate: preparation.application.candidate };
  }

  async preparationContext(id: string, leaseToken: string): Promise<object> {
    const preparation = await this.validPreparationLease(id, leaseToken);
    const candidate = preparation.application.candidate;
    const job = preparation.application.job;
    if (candidate.profileVersion !== preparation.candidateProfileVersion || job.contentHash !== preparation.jobContentHash) {
      await this.prisma.$transaction([
        this.prisma.applicationPreparation.update({ where: { id }, data: { status: 'NEEDS_REVIEW', lastError: 'Candidate profile or job changed after approval', leaseTokenHash: null, leaseExpiresAt: null } }),
        this.prisma.application.update({ where: { id: preparation.applicationId }, data: { status: 'NEEDS_REVIEW' } }),
      ]);
      throw new ConflictException('Candidate profile or job changed after approval');
    }
    const selectedCv = selectBaseCv(candidate.cvReferences, job);
    return {
      preparationId: preparation.id,
      applicationId: preparation.applicationId,
      version: preparation.version,
      instructions: preparation.instructions,
      selectedCv,
      candidate: { displayName: candidate.displayName, professionalSummary: candidate.professionalSummary, preferredRoles: candidate.preferredRoles, skills: candidate.skills, experience: candidate.experience, education: candidate.education },
      job: { id: job.id, title: job.title, company: job.company, location: job.location, employmentType: job.employmentType, workplaceType: job.workplaceType, categories: job.categories, description: job.description, requirements: job.requirements, applicationMethod: job.applicationMethod, applicationUrl: job.applicationUrl, applicationEmail: job.applicationEmail },
      constraints: { neverInventFacts: true, requireEvidenceIds: true, outputFormat: 'generatedApplicationSchema' },
    };
  }

  async completePreparation(id: string, leaseToken: string, input: unknown): Promise<object> {
    const generated = generatedApplicationSchema.parse(input);
    const preparation = await this.validPreparationLease(id, leaseToken);
    if (preparation.status === 'COMPLETED') return this.preparedResult(preparation.applicationId, id);
    const candidate = preparation.application.candidate;
    const job = preparation.application.job;
    if (candidate.profileVersion !== preparation.candidateProfileVersion || job.contentHash !== preparation.jobContentHash) throw new ConflictException('Preparation context is stale');
    const validation = validateGeneratedApplication(candidate, generated);
    if (!validation.valid) {
      await this.prisma.$transaction([
        this.prisma.applicationPreparation.update({ where: { id }, data: { status: 'NEEDS_REVIEW', lastError: validation.errors.join(','), leaseTokenHash: null, leaseExpiresAt: null } }),
        this.prisma.application.update({ where: { id: preparation.applicationId }, data: { status: 'NEEDS_REVIEW', errorCode: 'GENERATED_CONTENT_INVALID', errorDetails: { errors: validation.errors } } }),
      ]);
      return { applicationId: preparation.applicationId, preparationId: id, status: 'NEEDS_REVIEW', validationErrors: validation.errors };
    }
    const selectedCv = selectBaseCv(candidate.cvReferences, job);
    const cv = renderTailoredCv(candidate, generated); const coverLetter = renderCoverLetter(generated); const cvPdf = renderTextPdfBase64(cv); const coverLetterPdf = renderTextPdfBase64(coverLetter); const now = new Date();
    const target = candidate.telegramTarget ?? readApiConfig().OPENCLAW_TELEGRAM_TARGET;
    const webhookEnabled = Boolean(readApiConfig().OPENCLAW_WEBHOOK_URL);
    const result = await this.prisma.$transaction(async (tx) => {
      const current = await tx.applicationPreparation.findUniqueOrThrow({ where: { id } });
      if (current.status !== 'CLAIMED' || current.leaseTokenHash !== preparation.leaseTokenHash) throw new ConflictException('Preparation lease changed before completion');
      await tx.applicationArtifact.createMany({ data: [
        { applicationId: preparation.applicationId, preparationId: id, type: 'TAILORED_CV', content: cv, structuredData: generated as Prisma.InputJsonValue, contentHash: sha256(cv) },
        { applicationId: preparation.applicationId, preparationId: id, type: 'COVER_LETTER', content: coverLetter, structuredData: generated.coverLetter as Prisma.InputJsonValue, contentHash: sha256(coverLetter) },
        { applicationId: preparation.applicationId, preparationId: id, type: 'TAILORED_CV_PDF', format: 'pdf-base64', content: cvPdf, structuredData: generated as Prisma.InputJsonValue, contentHash: sha256(cvPdf) },
        { applicationId: preparation.applicationId, preparationId: id, type: 'COVER_LETTER_PDF', format: 'pdf-base64', content: coverLetterPdf, structuredData: generated.coverLetter as Prisma.InputJsonValue, contentHash: sha256(coverLetterPdf) },
      ], skipDuplicates: true });
      await tx.applicationPreparation.update({ where: { id }, data: { status: 'COMPLETED', completedAt: now, leaseExpiresAt: null, lastError: null } });
      await tx.application.update({ where: { id: preparation.applicationId }, data: { status: 'PREPARED', coverLetter, selectedCvReference: selectedCv?.id ?? null, errorCode: null, errorDetails: Prisma.JsonNull } });
      if (generated.model) await tx.aIUsageLog.create({ data: { preparationId: id, operation: 'APPLICATION_PREPARATION', provider: generated.model.provider, modelId: generated.model.modelId, promptVersion: 'application-preparation-v1', inputTokens: generated.model.inputTokens ?? null, outputTokens: generated.model.outputTokens ?? null, estimatedCost: generated.model.estimatedCost ?? null, durationMs: generated.model.durationMs ?? null } });
      if (target) await tx.applicationNotification.createMany({ data: [{ applicationId: preparation.applicationId, preparationId: id, target }], skipDuplicates: true });
      const webhook = webhookEnabled ? await tx.webhookDelivery.upsert({
        where: { eventType_aggregateId: { eventType: 'application.prepared', aggregateId: id } },
        create: { eventType: 'application.prepared', aggregateId: id, payload: { applicationId: preparation.applicationId } },
        update: { payload: { applicationId: preparation.applicationId } },
        select: { id: true },
      }) : null;
      const artifacts = await tx.applicationArtifact.findMany({ where: { preparationId: id }, select: { id: true, type: true, format: true, contentHash: true } });
      return { applicationId: preparation.applicationId, preparationId: id, status: 'PREPARED', artifacts, warnings: [], webhookDeliveryId: webhook?.id };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (result.webhookDeliveryId) await this.webhooks.enqueue(result.webhookDeliveryId);
    return {
      applicationId: result.applicationId,
      preparationId: result.preparationId,
      status: result.status,
      artifacts: result.artifacts,
      warnings: result.warnings,
    };
  }

  async failPreparation(id: string, leaseToken: string, error: string): Promise<object> {
    const preparation = await this.validPreparationLease(id, leaseToken); const terminal = preparation.attempts >= readApiConfig().PREPARATION_MAX_ATTEMPTS;
    const status = terminal ? 'FAILED' : 'PENDING';
    await this.prisma.applicationPreparation.update({ where: { id }, data: { status, lastError: error, leaseTokenHash: null, leaseExpiresAt: null } });
    if (terminal) await this.prisma.application.update({ where: { id: preparation.applicationId }, data: { status: 'FAILED', errorCode: 'PREPARATION_FAILED', errorDetails: { message: error } } });
    return { preparationId: id, status, attempts: preparation.attempts };
  }

  async regenerate(applicationId: string, instructions: string): Promise<object> {
    const application = await this.prisma.application.findUnique({ where: { id: applicationId }, include: { candidate: true, job: true, preparations: { orderBy: { version: 'desc' }, take: 1 } } });
    if (!application) throw new NotFoundException('Application not found');
    if (terminalApplicationStatuses.has(application.status)) throw new ConflictException('Application has already entered submission');
    const version = (application.preparations[0]?.version ?? 0) + 1;
    const webhookEnabled = Boolean(readApiConfig().OPENCLAW_WEBHOOK_URL);
    const result = await this.prisma.$transaction(async (tx) => {
      const preparation = await tx.applicationPreparation.create({ data: { applicationId, version, candidateProfileVersion: application.candidate.profileVersion, jobContentHash: application.job.contentHash, instructions } });
      await tx.application.update({ where: { id: applicationId }, data: { status: 'APPROVED', reviewedAt: null, errorCode: null, errorDetails: Prisma.JsonNull } });
      const webhook = webhookEnabled ? await tx.webhookDelivery.create({ data: { eventType: 'preparation.requested', aggregateId: preparation.id, payload: { applicationId } }, select: { id: true } }) : null;
      return { preparation, webhookDeliveryId: webhook?.id };
    });
    if (result.webhookDeliveryId) await this.webhooks.enqueue(result.webhookDeliveryId);
    const preparation = result.preparation;
    return preparation;
  }

  async accept(applicationId: string): Promise<object> {
    const application = await this.prisma.application.findUnique({ where: { id: applicationId } });
    if (!application) throw new NotFoundException('Application not found');
    if (application.status !== 'PREPARED') throw new ConflictException('Only a prepared application can be accepted');
    return this.prisma.application.update({ where: { id: applicationId }, data: { reviewedAt: new Date() } });
  }

  async reject(applicationId: string): Promise<object> {
    const application = await this.prisma.application.findUnique({ where: { id: applicationId } });
    if (!application) throw new NotFoundException('Application not found');
    if (terminalApplicationStatuses.has(application.status)) throw new ConflictException('Application has already entered submission');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.application.update({ where: { id: applicationId }, data: { status: 'SKIPPED', reviewedAt: new Date() } });
      await tx.candidateJobExclusion.upsert({ where: { candidateId_jobId: { candidateId: application.candidateId, jobId: application.jobId } }, create: { candidateId: application.candidateId, jobId: application.jobId, reasonType: 'USER_DISMISSED', reasons: ['APPLICATION_REJECTED'] }, update: {} });
      return updated;
    });
  }

  async get(applicationId: string): Promise<object> {
    const application = await this.prisma.application.findUnique({ where: { id: applicationId }, include: { job: true, candidate: { select: { id: true, displayName: true, profileVersion: true } }, preparations: { orderBy: { version: 'desc' } }, artifacts: { orderBy: { createdAt: 'desc' } } } });
    if (!application) throw new NotFoundException('Application not found'); return application;
  }

  async list(candidateId: string | undefined, status: ApplicationStatus | undefined, skip: number, take: number): Promise<{ items: object[]; total: number }> {
    const where: Prisma.ApplicationWhereInput = { ...(candidateId ? { candidateId } : {}), ...(status ? { status } : {}) };
    const [items, total] = await this.prisma.$transaction([this.prisma.application.findMany({ where, include: { job: true, candidate: { select: { displayName: true } } }, orderBy: { updatedAt: 'desc' }, skip, take }), this.prisma.application.count({ where })]);
    return { items, total };
  }

  async artifact(id: string): Promise<object> { const artifact = await this.prisma.applicationArtifact.findUnique({ where: { id } }); if (!artifact) throw new NotFoundException('Artifact not found'); return artifact; }

  private async validPreparationLease(id: string, token: string) {
    const preparation = await this.prisma.applicationPreparation.findUnique({ where: { id }, include: { application: { include: { candidate: { include: { skills: true, experience: true, education: true } }, job: true } } } });
    if (!preparation) throw new NotFoundException('Preparation not found');
    const tokenMatches = Boolean(preparation.leaseTokenHash && secureEquals(preparation.leaseTokenHash, sha256(token)));
    if (preparation.status === 'COMPLETED' && tokenMatches) return preparation;
    if (preparation.status !== 'CLAIMED' || !tokenMatches || !preparation.leaseExpiresAt || preparation.leaseExpiresAt < new Date()) throw new ConflictException('Preparation lease is invalid or expired');
    return preparation;
  }

  private async preparedResult(applicationId: string, preparationId: string): Promise<object> {
    const artifacts = await this.prisma.applicationArtifact.findMany({ where: { preparationId }, select: { id: true, type: true, format: true, contentHash: true } });
    return { applicationId, preparationId, status: 'PREPARED', artifacts, warnings: [] };
  }
}

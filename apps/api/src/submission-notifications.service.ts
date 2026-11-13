import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@applykestrel/database';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { sha256 } from '@applykestrel/shared';
import { readApiConfig } from './config.js';

const secureEquals = (left: string, right: string): boolean => { const a = Buffer.from(left); const b = Buffer.from(right); return a.length === b.length && timingSafeEqual(a, b); };

@Injectable()
export class SubmissionNotificationsService {
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  async claim(): Promise<object | null> {
    const config = readApiConfig(); const now = new Date(); const token = randomBytes(32).toString('base64url'); const tokenHash = sha256(token); const leaseExpiresAt = new Date(now.getTime() + config.NOTIFICATION_LEASE_SECONDS * 1000);
    const notification = await this.prisma.$transaction(async (tx) => {
      await tx.submissionNotification.updateMany({ where: { status: 'CLAIMED', leaseExpiresAt: { lt: now }, attempts: { lt: config.NOTIFICATION_MAX_ATTEMPTS } }, data: { status: 'PENDING', leaseTokenHash: null, leaseExpiresAt: null } });
      await tx.submissionNotification.updateMany({ where: { status: 'CLAIMED', leaseExpiresAt: { lt: now }, attempts: { gte: config.NOTIFICATION_MAX_ATTEMPTS } }, data: { status: 'FAILED', failedAt: now, lastError: 'Delivery lease expired too many times', leaseTokenHash: null, leaseExpiresAt: null } });
      const next = await tx.submissionNotification.findFirst({ where: { status: 'PENDING', attempts: { lt: config.NOTIFICATION_MAX_ATTEMPTS } }, orderBy: { createdAt: 'asc' }, include: { attempt: true, application: { include: { job: true, candidate: { select: { displayName: true } } } } } });
      if (!next) return null;
      const claimed = await tx.submissionNotification.updateMany({ where: { id: next.id, status: 'PENDING' }, data: { status: 'CLAIMED', attempts: { increment: 1 }, leaseTokenHash: tokenHash, leaseExpiresAt } });
      return claimed.count === 1 ? next : null;
    }, { isolationLevel: 'Serializable' });
    if (!notification) return null;
    const base = `${notification.application.job.title}\n${notification.application.job.company ?? 'Company not provided'}`;
    const preview = notification.attempt.preview as { summary?: string; questions?: string[] } | null;
    const message = notification.kind === 'PREVIEW'
      ? `Submission ready for final confirmation\n\n${base}\n\n${preview?.summary ?? 'Review the prepared submission.'}`
      : notification.kind === 'INPUT_REQUIRED'
        ? `Application needs your input\n\n${base}\n\n${(preview?.questions ?? []).map((question, index) => `${String(index + 1)}. ${question}`).join('\n')}`
        : `Application submitted\n\n${base}\n\n${notification.attempt.confirmation ?? 'Submission completed.'}`;
    const buttons = notification.kind === 'PREVIEW' ? [[{ text: 'Submit now', callback_data: `confirm-submission ${notification.attemptId}` }, { text: 'Cancel', callback_data: `cancel-submission ${notification.attemptId}` }]] : notification.kind === 'INPUT_REQUIRED' ? [[{ text: 'Provide answers', callback_data: `answer-submission ${notification.attemptId}` }]] : [];
    return { notificationId: notification.id, leaseToken: token, leaseExpiresAt, target: notification.target, kind: notification.kind, attemptId: notification.attemptId, applicationId: notification.applicationId, message, buttons, preview: notification.attempt.preview };
  }
  async complete(id: string, token: string, externalMessageId?: string): Promise<object> { const row = await this.valid(id, token); const sentAt = new Date(); const updated = await this.prisma.submissionNotification.updateMany({ where: { id, status: 'CLAIMED', leaseTokenHash: row.leaseTokenHash }, data: { status: 'SENT', sentAt, externalMessageId: externalMessageId ?? null, leaseTokenHash: null, leaseExpiresAt: null, lastError: null } }); if (updated.count !== 1) throw new ConflictException('Notification lease changed'); return { id, status: 'SENT', sentAt }; }
  async fail(id: string, token: string, error: string): Promise<object> { const row = await this.valid(id, token); const terminal = row.attempts >= readApiConfig().NOTIFICATION_MAX_ATTEMPTS; const status = terminal ? 'FAILED' : 'PENDING'; await this.prisma.submissionNotification.update({ where: { id }, data: { status, failedAt: terminal ? new Date() : null, lastError: error, leaseTokenHash: null, leaseExpiresAt: null } }); return { id, status, attempts: row.attempts }; }
  private async valid(id: string, token: string) { const row = await this.prisma.submissionNotification.findUnique({ where: { id } }); if (!row) throw new NotFoundException('Submission notification not found'); if (row.status !== 'CLAIMED' || !row.leaseTokenHash || !row.leaseExpiresAt || row.leaseExpiresAt < new Date() || !secureEquals(row.leaseTokenHash, sha256(token))) throw new ConflictException('Notification lease is invalid or expired'); return row; }
}

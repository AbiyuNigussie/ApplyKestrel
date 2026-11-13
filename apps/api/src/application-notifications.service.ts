import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService } from '@applykestrel/database';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { sha256 } from '@applykestrel/shared';
import { readApiConfig } from './config.js';

const secureEquals = (left: string, right: string): boolean => {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

export interface ApplicationNotificationClaim {
  notificationId: string;
  leaseToken: string;
  leaseExpiresAt: Date;
  target: string;
  applicationId: string;
  preparationId: string;
  artifacts: Array<{ id: string; type: 'TAILORED_CV' | 'COVER_LETTER' | 'TAILORED_CV_PDF' | 'COVER_LETTER_PDF'; format: string }>;
  message: string;
  buttons: Array<Array<{ text: string; callback_data: string }>>;
}

@Injectable()
export class ApplicationNotificationsService {
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async claim(): Promise<ApplicationNotificationClaim | null> {
    const config = readApiConfig(); const now = new Date(); const token = randomBytes(32).toString('base64url'); const tokenHash = sha256(token);
    const leaseExpiresAt = new Date(now.getTime() + config.NOTIFICATION_LEASE_SECONDS * 1000);
    const notification = await this.prisma.$transaction(async (tx) => {
      await tx.applicationNotification.updateMany({ where: { status: 'CLAIMED', leaseExpiresAt: { lt: now }, attempts: { lt: config.NOTIFICATION_MAX_ATTEMPTS } }, data: { status: 'PENDING', leaseTokenHash: null, leaseExpiresAt: null } });
      await tx.applicationNotification.updateMany({ where: { status: 'CLAIMED', leaseExpiresAt: { lt: now }, attempts: { gte: config.NOTIFICATION_MAX_ATTEMPTS } }, data: { status: 'FAILED', failedAt: now, lastError: 'Delivery lease expired too many times', leaseTokenHash: null, leaseExpiresAt: null } });
      const next = await tx.applicationNotification.findFirst({ where: { status: 'PENDING', attempts: { lt: config.NOTIFICATION_MAX_ATTEMPTS } }, orderBy: { createdAt: 'asc' }, include: { application: { include: { job: true, candidate: { select: { displayName: true } } } }, preparation: { include: { artifacts: { select: { id: true, type: true, format: true } } } } } });
      if (!next) return null;
      const claimed = await tx.applicationNotification.updateMany({ where: { id: next.id, status: 'PENDING' }, data: { status: 'CLAIMED', attempts: { increment: 1 }, leaseTokenHash: tokenHash, leaseExpiresAt } });
      return claimed.count === 1 ? next : null;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (!notification) return null;
    return {
      notificationId: notification.id, leaseToken: token, leaseExpiresAt, target: notification.target,
      applicationId: notification.applicationId, preparationId: notification.preparationId, artifacts: notification.preparation.artifacts,
      message: `Application package prepared for ${notification.application.candidate.displayName}\n\n${notification.application.job.title}\n${notification.application.job.company ?? 'Company not provided'}\n\nReview the tailored CV and cover letter before accepting.`,
      buttons: [[{ text: 'Accept package', callback_data: `accept-application ${notification.applicationId}` }, { text: 'Reject', callback_data: `reject-application ${notification.applicationId}` }], [{ text: 'Request changes', callback_data: `regenerate-application ${notification.applicationId}` }]],
    };
  }

  async complete(id: string, token: string, externalMessageId?: string): Promise<object> {
    const notification = await this.validLease(id, token); const sentAt = new Date();
    const result = await this.prisma.applicationNotification.updateMany({ where: { id, status: 'CLAIMED', leaseTokenHash: notification.leaseTokenHash }, data: { status: 'SENT', sentAt, externalMessageId: externalMessageId ?? null, leaseTokenHash: null, leaseExpiresAt: null, lastError: null } });
    if (result.count !== 1) throw new ConflictException('Notification lease changed before completion'); return { id, status: 'SENT', sentAt };
  }

  async fail(id: string, token: string, error: string): Promise<object> {
    const notification = await this.validLease(id, token); const terminal = notification.attempts >= readApiConfig().NOTIFICATION_MAX_ATTEMPTS; const status = terminal ? 'FAILED' : 'PENDING';
    await this.prisma.applicationNotification.update({ where: { id }, data: { status, failedAt: terminal ? new Date() : null, lastError: error, leaseTokenHash: null, leaseExpiresAt: null } });
    return { id, status, attempts: notification.attempts };
  }

  private async validLease(id: string, token: string) {
    const notification = await this.prisma.applicationNotification.findUnique({ where: { id } });
    if (!notification) throw new NotFoundException('Application notification not found');
    if (notification.status !== 'CLAIMED' || !notification.leaseTokenHash || !notification.leaseExpiresAt || notification.leaseExpiresAt < new Date() || !secureEquals(notification.leaseTokenHash, sha256(token))) throw new ConflictException('Notification lease is invalid or expired');
    return notification;
  }
}

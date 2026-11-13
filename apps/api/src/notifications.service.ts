import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrismaService } from '@applykestrel/database';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { sha256 } from '@applykestrel/shared';
import { readApiConfig } from './config.js';

const secureEquals = (left: string, right: string): boolean => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

@Injectable()
export class NotificationsService {
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async claim(candidateId?: string): Promise<object | null> {
    const config = readApiConfig();
    const now = new Date();
    const token = randomBytes(32).toString('base64url');
    const tokenHash = sha256(token);
    const expiresAt = new Date(now.getTime() + config.NOTIFICATION_LEASE_SECONDS * 1000);
    const notification = await this.prisma.$transaction(async (tx) => {
      await tx.jobNotification.updateMany({ where: { status: 'CLAIMED', leaseExpiresAt: { lt: now }, attempts: { lt: config.NOTIFICATION_MAX_ATTEMPTS } }, data: { status: 'PENDING', leaseTokenHash: null, leaseExpiresAt: null } });
      await tx.jobNotification.updateMany({ where: { status: 'CLAIMED', leaseExpiresAt: { lt: now }, attempts: { gte: config.NOTIFICATION_MAX_ATTEMPTS } }, data: { status: 'FAILED', failedAt: now, leaseTokenHash: null, leaseExpiresAt: null, lastError: 'Delivery lease expired too many times' } });
      const next = await tx.jobNotification.findFirst({ where: { status: 'PENDING', attempts: { lt: config.NOTIFICATION_MAX_ATTEMPTS }, ...(candidateId ? { candidateId } : {}) }, orderBy: { createdAt: 'asc' }, include: { job: true, match: true, candidate: { select: { displayName: true } } } });
      if (!next) return null;
      const claimed = await tx.jobNotification.updateMany({ where: { id: next.id, status: 'PENDING' }, data: { status: 'CLAIMED', attempts: { increment: 1 }, leaseTokenHash: tokenHash, leaseExpiresAt: expiresAt } });
      return claimed.count === 1 ? next : null;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (!notification) return null;
    const salary = notification.job.salaryText ? `\nSalary: ${notification.job.salaryText}` : '';
    const fit = notification.match.fitSignals.length > 0 ? `\nMatches: ${notification.match.fitSignals.join(', ')}` : '';
    const viewUrl = notification.job.applicationUrl ?? notification.job.canonicalUrl;
    const dismissCommand = `dismiss ${notification.id}`;
    const approveCommand = `approve ${notification.id}`;
    return {
      notificationId: notification.id,
      leaseToken: token,
      leaseExpiresAt: expiresAt,
      target: notification.target,
      message: `New job for ${notification.candidate.displayName}\n\n${notification.job.title}\n${notification.job.company ?? 'Company not provided'}\n${notification.job.location ?? 'Location not provided'}${salary}${fit}`,
      viewUrl,
      dismissCommand,
      buttons: [[{ text: 'Approve & Prepare', callback_data: approveCommand }], [{ text: 'View job', url: viewUrl }, { text: 'Dismiss', callback_data: dismissCommand }]],
    };
  }

  async complete(id: string, leaseToken: string, externalMessageId?: string): Promise<object> {
    const notification = await this.validLease(id, leaseToken);
    const sentAt = new Date();
    const updated = await this.prisma.jobNotification.updateMany({ where: { id, status: 'CLAIMED', leaseTokenHash: notification.leaseTokenHash }, data: { status: 'SENT', sentAt, externalMessageId: externalMessageId ?? null, leaseTokenHash: null, leaseExpiresAt: null, lastError: null } });
    if (updated.count !== 1) throw new ConflictException('Notification lease changed before completion');
    return { id, status: 'SENT', sentAt };
  }

  async fail(id: string, leaseToken: string, error: string): Promise<object> {
    const notification = await this.validLease(id, leaseToken);
    const terminal = notification.attempts >= readApiConfig().NOTIFICATION_MAX_ATTEMPTS;
    const status = terminal ? 'FAILED' : 'PENDING';
    const updated = await this.prisma.jobNotification.updateMany({ where: { id, status: 'CLAIMED', leaseTokenHash: notification.leaseTokenHash }, data: { status, failedAt: terminal ? new Date() : null, lastError: error, leaseTokenHash: null, leaseExpiresAt: null } });
    if (updated.count !== 1) throw new ConflictException('Notification lease changed before failure acknowledgement');
    return { id, status, attempts: notification.attempts };
  }

  async dismiss(id: string): Promise<object> {
    const notification = await this.prisma.jobNotification.findUnique({ where: { id } });
    if (!notification) throw new NotFoundException('Notification not found');
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.jobNotification.update({ where: { id }, data: { status: 'DISMISSED', dismissedAt: new Date(), leaseTokenHash: null, leaseExpiresAt: null } });
      await tx.candidateJobExclusion.upsert({ where: { candidateId_jobId: { candidateId: notification.candidateId, jobId: notification.jobId } }, create: { candidateId: notification.candidateId, jobId: notification.jobId, reasonType: 'USER_DISMISSED', reasons: ['USER_DISMISSED'] }, update: {} });
      return { id: updated.id, status: updated.status, dismissedAt: updated.dismissedAt };
    });
  }

  private async validLease(id: string, token: string) {
    const notification = await this.prisma.jobNotification.findUnique({ where: { id } });
    if (!notification) throw new NotFoundException('Notification not found');
    if (notification.status !== 'CLAIMED' || !notification.leaseTokenHash || !notification.leaseExpiresAt || notification.leaseExpiresAt < new Date() || !secureEquals(notification.leaseTokenHash, sha256(token))) throw new ConflictException('Notification lease is invalid or expired');
    return notification;
  }
}

import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Worker, type Job as QueueJob } from 'bullmq';
import { Prisma, PrismaService } from '@applykestrel/database';
import { DETERMINISTIC_RULES_VERSION, evaluateDeterministically } from '@applykestrel/matching';
import { errorMessage, redisConnectionFromUrl } from '@applykestrel/shared';
import { readWorkerConfig } from './config.js';

interface MatchingJobData { executionId: string; candidateId: string; jobIds?: string[]; maxJobs: number }

@Injectable()
export class MatchingProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MatchingProcessor.name);
  private worker?: Worker<MatchingJobData>;
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    this.worker = new Worker('job-matching', (job) => this.process(job), { connection: redisConnectionFromUrl(readWorkerConfig().REDIS_URL), concurrency: 1 });
    this.worker.on('failed', (job, error) => { this.logger.error({ message: 'Matching job failed', queueJobId: job?.id, error: errorMessage(error) }); });
  }
  async onModuleDestroy(): Promise<void> { await this.worker?.close(); }

  private async process(queueJob: QueueJob<MatchingJobData>): Promise<void> {
    const { executionId, candidateId, jobIds, maxJobs } = queueJob.data;
    await this.prisma.agentExecution.update({ where: { id: executionId }, data: { status: 'RUNNING', startedAt: new Date(), completedAt: null, errorCode: null, errorDetails: Prisma.JsonNull } });
    const stats = { selected: 0, eligible: 0, skipped: 0, previouslyExcluded: 0, cached: 0, notificationsCreated: 0 };
    try {
      const candidate = await this.prisma.candidate.findUniqueOrThrow({ where: { id: candidateId }, include: { skills: true, experience: true } });
      if (!candidate.active) {
        await this.prisma.agentExecution.update({ where: { id: executionId }, data: { status: 'DEFERRED', completedAt: new Date(), stats: { ...stats, reason: 'CANDIDATE_INACTIVE' } } });
        return;
      }
      const jobs = await this.prisma.job.findMany({ where: { status: 'ACTIVE', exclusions: { none: { candidateId } }, ...(jobIds ? { id: { in: jobIds } } : {}) }, orderBy: { firstDiscoveredAt: 'desc' }, take: maxJobs });
      stats.selected = jobs.length;
      for (const job of jobs) {
        const excluded = await this.prisma.candidateJobExclusion.findUnique({ where: { candidateId_jobId: { candidateId, jobId: job.id } } });
        if (excluded) { stats.previouslyExcluded += 1; continue; }
        let match = await this.prisma.jobMatch.findUnique({ where: { candidateId_jobId_profileVersion_jobContentHash_rulesVersion: { candidateId, jobId: job.id, profileVersion: candidate.profileVersion, jobContentHash: job.contentHash, rulesVersion: DETERMINISTIC_RULES_VERSION } } });
        if (match) stats.cached += 1;
        else {
          const evaluation = evaluateDeterministically({ ...candidate, minimumSalary: candidate.minimumSalary?.toNumber() ?? null }, job);
          match = await this.prisma.jobMatch.create({ data: { candidateId, jobId: job.id, profileVersion: candidate.profileVersion, jobContentHash: job.contentHash, rulesVersion: DETERMINISTIC_RULES_VERSION, outcome: evaluation.outcome, fitSignals: evaluation.fitSignals, matchedSkills: evaluation.matchedSkills, rejectionReasons: evaluation.rejectionReasons, details: evaluation.details as Prisma.InputJsonValue } });
        }
        if (match.outcome === 'SKIPPED') {
          stats.skipped += 1;
          await this.prisma.$transaction([
            this.prisma.candidateJobExclusion.createMany({ data: [{ candidateId, jobId: job.id, reasonType: 'FILTER', reasons: match.rejectionReasons }], skipDuplicates: true }),
            this.prisma.jobNotification.updateMany({ where: { candidateId, jobId: job.id, status: { in: ['PENDING', 'CLAIMED'] } }, data: { status: 'DISMISSED', dismissedAt: new Date(), leaseTokenHash: null, leaseExpiresAt: null } }),
          ]);
          continue;
        }
        stats.eligible += 1;
        const target = candidate.telegramTarget ?? readWorkerConfig().OPENCLAW_TELEGRAM_TARGET;
        if (candidate.notificationsEnabled && target) {
          const existingNotification = await this.prisma.jobNotification.findUnique({ where: { candidateId_jobId_channel: { candidateId, jobId: job.id, channel: 'telegram' } } });
          if (!existingNotification) {
            const created = await this.prisma.jobNotification.createMany({ data: [{ candidateId, jobId: job.id, matchId: match.id, target }], skipDuplicates: true });
            stats.notificationsCreated += created.count;
          } else if (existingNotification.status === 'PENDING') {
            await this.prisma.jobNotification.update({ where: { id: existingNotification.id }, data: { matchId: match.id, target } });
          }
        }
      }
      await this.prisma.agentExecution.update({ where: { id: executionId }, data: { status: 'SUCCEEDED', completedAt: new Date(), stats } });
      this.logger.log({ message: 'Deterministic matching completed', executionId, stats });
    } catch (error) {
      await this.prisma.agentExecution.update({ where: { id: executionId }, data: { status: 'FAILED', completedAt: new Date(), errorCode: 'MATCHING_FAILED', errorDetails: { message: errorMessage(error) }, stats } });
      throw error;
    }
  }
}

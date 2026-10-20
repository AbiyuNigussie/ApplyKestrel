import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@applykestrel/database';
import { SchedulingError, scheduleMatching, type MatchingJobData } from '@applykestrel/orchestration';
import type { Queue } from 'bullmq';
import { readApiConfig } from './config.js';

export const MatchingQueueToken = Symbol('MATCHING_QUEUE');

@Injectable()
export class MatchingService {
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService, @Inject(MatchingQueueToken) private readonly queue: Queue<MatchingJobData>) {}

  async enqueue(candidateId: string, jobIds?: string[], maxJobs?: number): Promise<object> {
    const config = readApiConfig();
    try {
      return await scheduleMatching(this.prisma, this.queue, candidateId, {
        maxJobs: Math.min(maxJobs ?? config.MATCH_MAX_JOBS, config.MATCH_MAX_JOBS),
        dedupWindowSeconds: config.MATCH_DEDUP_WINDOW_SECONDS,
      }, jobIds);
    } catch (error) {
      if (error instanceof SchedulingError && error.code === 'CANDIDATE_NOT_FOUND') throw new NotFoundException(error.message);
      if (error instanceof SchedulingError && error.code === 'CANDIDATE_INACTIVE') throw new ConflictException(error.message);
      throw error;
    }
  }
}

import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Query, UseGuards } from '@nestjs/common';
import { PrismaService, type Prisma } from '@applykestrel/database';
import { apiSuccess, paginationSchema } from '@applykestrel/shared';
import { z } from 'zod';
import { ApiKeyGuard } from './api-key.guard.js';
import { MatchingService } from './matching.service.js';

const evaluationSchema = z.object({ jobIds: z.array(z.uuid()).min(1).max(100).optional(), maxJobs: z.number().int().min(1).max(1000).optional() }).strict();
const opportunitySchema = paginationSchema.extend({ outcome: z.enum(['ELIGIBLE', 'SKIPPED']).optional(), reason: z.string().trim().min(1).max(100).optional() });

@Controller('candidates/:candidateId')
@UseGuards(ApiKeyGuard)
export class MatchingController {
  public constructor(@Inject(MatchingService) private readonly matching: MatchingService, @Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Post('evaluations')
  @HttpCode(HttpStatus.ACCEPTED)
  async evaluate(@Param('candidateId') candidateId: string, @Body() body: unknown): Promise<object> {
    const input = evaluationSchema.parse(body ?? {});
    return apiSuccess(await this.matching.enqueue(z.uuid().parse(candidateId), input.jobIds, input.maxJobs));
  }

  @Get('opportunities')
  async opportunities(@Param('candidateId') candidateId: string, @Query() query: Record<string, unknown>): Promise<object> {
    const id = z.uuid().parse(candidateId);
    const input = opportunitySchema.parse(query);
    const where: Prisma.JobMatchWhereInput = {
      candidateId: id,
      ...(input.outcome ? { outcome: input.outcome } : {}),
      ...(input.reason ? { rejectionReasons: { has: input.reason } } : {}),
      ...(input.outcome === 'ELIGIBLE' || !input.outcome ? { job: { exclusions: { none: { candidateId: id } } } } : {}),
    };
    const [items, groups] = await this.prisma.$transaction([
      this.prisma.jobMatch.findMany({ where, distinct: ['jobId'], include: { job: { include: { source: { select: { key: true, name: true } } } }, notifications: { select: { id: true, status: true, attempts: true, sentAt: true, dismissedAt: true } } }, orderBy: { updatedAt: 'desc' }, skip: (input.page - 1) * input.pageSize, take: input.pageSize }),
      this.prisma.jobMatch.groupBy({ by: ['jobId'], where, orderBy: { jobId: 'asc' } }),
    ]);
    const total = groups.length;
    return apiSuccess(items, { page: input.page, pageSize: input.pageSize, total, totalPages: Math.ceil(total / input.pageSize) });
  }
}

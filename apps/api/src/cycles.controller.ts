import { Body, Controller, Get, HttpCode, HttpStatus, Inject, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { PrismaService } from '@applykestrel/database';
import { apiSuccess } from '@applykestrel/shared';
import { z } from 'zod';
import { ApiKeyGuard } from './api-key.guard.js';
import { CycleService } from './cycle.service.js';

const cycleSchema = z.object({ maxPages: z.number().int().min(1).max(100).optional(), maxJobs: z.number().int().min(1).max(1000).optional() }).strict();

@Controller('cycles')
@UseGuards(ApiKeyGuard)
export class CyclesController {
  public constructor(@Inject(CycleService) private readonly cycles: CycleService, @Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Post() @HttpCode(HttpStatus.ACCEPTED)
  async start(@Body() body: unknown): Promise<object> {
    const input = cycleSchema.parse(body ?? {});
    return apiSuccess(await this.cycles.enqueue(input.maxPages, input.maxJobs));
  }

  @Get(':id')
  async get(@Param('id') id: string): Promise<object> {
    const cycle = await this.prisma.agentExecution.findFirst({ where: { id: z.uuid().parse(id), operation: 'JOB_CYCLE' } });
    if (!cycle) throw new NotFoundException('Cycle not found');
    return apiSuccess(cycle);
  }
}

import { Controller, Get, Inject, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '@applykestrel/database';
import { apiSuccess } from '@applykestrel/shared';
import { ApiKeyGuard } from './api-key.guard.js';

@Controller('executions')
@UseGuards(ApiKeyGuard)
export class ExecutionsController {
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  @Get(':id')
  async get(@Param('id') id: string): Promise<object> {
    const execution = await this.prisma.agentExecution.findUnique({ where: { id: z.uuid().parse(id) } });
    if (!execution) throw new NotFoundException('Execution not found');
    return apiSuccess(execution);
  }
}

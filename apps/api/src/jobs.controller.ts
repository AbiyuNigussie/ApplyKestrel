import { Controller, Get, HttpCode, HttpStatus, Inject, NotFoundException, Param, Post, Query, Body, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '@applykestrel/database';
import { apiSuccess, paginationSchema } from '@applykestrel/shared';
import { ApiKeyGuard } from './api-key.guard.js';
import { DiscoveryService } from './discovery.service.js';

const discoverSchema = z.object({ source: z.literal('ethiojobs').default('ethiojobs'), maxPages: z.number().int().min(1).max(100).optional() });
const listSchema = paginationSchema.extend({
  status: z.enum(['ACTIVE', 'EXPIRED', 'REMOVED', 'UNKNOWN']).optional(),
  source: z.string().min(1).optional(),
  q: z.string().trim().min(1).max(200).optional(),
});

@Controller('jobs')
export class JobsController {
  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
  ) {}

  @Post('discover')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(ApiKeyGuard)
  async discover(@Body() body: unknown): Promise<object> {
    const input = discoverSchema.parse(body ?? {});
    return apiSuccess(await this.discovery.enqueue(input.maxPages));
  }

  @Get()
  async list(@Query() query: Record<string, unknown>): Promise<object> {
    const input = listSchema.parse(query);
    const where = {
      ...(input.status ? { status: input.status } : {}),
      ...(input.source ? { source: { key: input.source } } : {}),
      ...(input.q ? { OR: [
        { title: { contains: input.q, mode: 'insensitive' as const } },
        { company: { contains: input.q, mode: 'insensitive' as const } },
        { description: { contains: input.q, mode: 'insensitive' as const } },
      ] } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.job.findMany({ where, include: { source: { select: { key: true, name: true } } }, orderBy: [{ firstDiscoveredAt: 'desc' }, { id: 'desc' }], skip: (input.page - 1) * input.pageSize, take: input.pageSize }),
      this.prisma.job.count({ where }),
    ]);
    return apiSuccess(items, { page: input.page, pageSize: input.pageSize, total, totalPages: Math.ceil(total / input.pageSize) });
  }

  @Get(':id')
  async get(@Param('id') id: string): Promise<object> {
    const parsedId = z.uuid().parse(id);
    const job = await this.prisma.job.findUnique({ where: { id: parsedId }, include: { source: { select: { key: true, name: true } } } });
    if (!job) throw new NotFoundException('Job not found');
    return apiSuccess(job);
  }
}

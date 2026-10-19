import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { Queue } from 'bullmq';
import { PrismaService } from '@applykestrel/database';
import { apiSuccess } from '@applykestrel/shared';
import { DISCOVERY_QUEUE } from './discovery.service.js';

@Controller('health')
export class HealthController {
  public constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(DISCOVERY_QUEUE) private readonly queue: Queue,
  ) {}
  @Get()
  async health(): Promise<object> {
    const checks = { database: false, redis: false };
    try { await this.prisma.$queryRaw`SELECT 1`; checks.database = true; } catch { /* reported below */ }
    try { await this.queue.getJobCounts('waiting'); checks.redis = true; } catch { /* reported below */ }
    if (!checks.database || !checks.redis) throw new ServiceUnavailableException({ status: 'degraded', checks });
    return apiSuccess({ status: 'ok', checks });
  }
}

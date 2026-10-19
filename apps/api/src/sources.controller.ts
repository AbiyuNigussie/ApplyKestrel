import { Controller, Get, Inject } from '@nestjs/common';
import { PrismaService } from '@applykestrel/database';
import { apiSuccess } from '@applykestrel/shared';

@Controller('sources')
export class SourcesController {
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  @Get()
  async list(): Promise<object> {
    return apiSuccess(await this.prisma.jobSource.findMany({
      select: { id: true, key: true, name: true, baseUrl: true, enabled: true, lastCompletedAt: true, createdAt: true, updatedAt: true },
      orderBy: { name: 'asc' },
    }));
  }
}

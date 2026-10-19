import { Inject, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '@applykestrel/database';
import { readApiConfig } from './config.js';

@Injectable()
export class SourceBootstrapService implements OnApplicationBootstrap {
  public constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  async onApplicationBootstrap(): Promise<void> {
    const config = readApiConfig();
    await this.prisma.jobSource.upsert({
      where: { key: 'ethiojobs' },
      create: { key: 'ethiojobs', name: 'Ethiojobs', baseUrl: config.ETHIOJOBS_BASE_URL, enabled: config.ETHIOJOBS_LIVE_ENABLED },
      update: { baseUrl: config.ETHIOJOBS_BASE_URL, enabled: config.ETHIOJOBS_LIVE_ENABLED },
    });
  }
}

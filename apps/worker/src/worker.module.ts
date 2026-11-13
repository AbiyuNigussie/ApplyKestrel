import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { PrismaService } from '@applykestrel/database';
import { DiscoveryProcessor } from './discovery.processor.js';
import { MatchingProcessor } from './matching.processor.js';
import { CycleProcessor } from './cycle.processor.js';
import { WebhookProcessor } from './webhook.processor.js';
import { WebhookQueue } from './webhook.queue.js';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), LoggerModule.forRoot({ pinoHttp: { level: process.env.LOG_LEVEL ?? 'info', redact: ['*.email', '*.applicationEmail', '*.rawPayload'] } })],
  providers: [PrismaService, DiscoveryProcessor, MatchingProcessor, CycleProcessor, WebhookQueue, WebhookProcessor],
})
export class WorkerModule {}

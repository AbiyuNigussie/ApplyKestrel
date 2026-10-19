import { Module, RequestMethod } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { PrismaService } from '@applykestrel/database';
import { ApiKeyGuard } from './api-key.guard.js';
import { DiscoveryService, DISCOVERY_QUEUE } from './discovery.service.js';
import { ExecutionsController } from './executions.controller.js';
import { HealthController } from './health.controller.js';
import { JobsController } from './jobs.controller.js';
import { SourcesController } from './sources.controller.js';
import { SourceBootstrapService } from './source-bootstrap.service.js';
import { DiscoveryQueue } from './discovery.queue.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    LoggerModule.forRoot({
      forRoutes: [{ path: '{*splat}', method: RequestMethod.ALL }],
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? 'info',
        redact: ['req.headers.authorization', 'req.body.personalInfo', '*.email', '*.applicationEmail', '*.rawPayload'],
      },
    }),
  ],
  controllers: [JobsController, SourcesController, ExecutionsController, HealthController],
  providers: [
    PrismaService,
    ApiKeyGuard,
    DiscoveryService,
    SourceBootstrapService,
    DiscoveryQueue,
    { provide: DISCOVERY_QUEUE, useExisting: DiscoveryQueue },
  ],
})
export class AppModule {}

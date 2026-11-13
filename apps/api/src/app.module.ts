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
import { CandidateCryptoService } from './candidate-crypto.service.js';
import { CandidatesController } from './candidates.controller.js';
import { CandidatesService } from './candidates.service.js';
import { MatchingController } from './matching.controller.js';
import { MatchingQueue } from './matching.queue.js';
import { MatchingQueueToken, MatchingService } from './matching.service.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { CycleQueue } from './cycle.queue.js';
import { CyclesController } from './cycles.controller.js';
import { CycleService } from './cycle.service.js';
import { ApplicationsService } from './applications.service.js';
import { ApplicationsController } from './applications.controller.js';
import { PreparationsController } from './preparations.controller.js';
import { ApplicationNotificationsService } from './application-notifications.service.js';
import { ApplicationNotificationsController } from './application-notifications.controller.js';
import { WebhookQueue } from './webhook.queue.js';
import { WebhooksController } from './webhooks.controller.js';
import { SubmissionsController } from './submissions.controller.js';
import { SubmissionsService } from './submissions.service.js';
import { SubmissionNotificationsController } from './submission-notifications.controller.js';
import { SubmissionNotificationsService } from './submission-notifications.service.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    LoggerModule.forRoot({
      forRoutes: [{ path: '{*splat}', method: RequestMethod.ALL }],
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? 'info',
        redact: ['req.headers.authorization', 'req.body.personalInfo', 'req.body.leaseToken', '*.email', '*.applicationEmail', '*.rawPayload', '*.leaseToken'],
      },
    }),
  ],
  controllers: [JobsController, SourcesController, ExecutionsController, HealthController, CandidatesController, MatchingController, NotificationsController, CyclesController, ApplicationsController, PreparationsController, ApplicationNotificationsController, WebhooksController, SubmissionsController, SubmissionNotificationsController],
  providers: [
    PrismaService,
    ApiKeyGuard,
    DiscoveryService,
    SourceBootstrapService,
    DiscoveryQueue,
    MatchingQueue,
    CandidateCryptoService,
    CandidatesService,
    MatchingService,
    NotificationsService,
    CycleQueue,
    CycleService,
    ApplicationsService,
    ApplicationNotificationsService,
    WebhookQueue,
    SubmissionsService,
    SubmissionNotificationsService,
    { provide: DISCOVERY_QUEUE, useExisting: DiscoveryQueue },
    { provide: MatchingQueueToken, useExisting: MatchingQueue },
  ],
})
export class AppModule {}

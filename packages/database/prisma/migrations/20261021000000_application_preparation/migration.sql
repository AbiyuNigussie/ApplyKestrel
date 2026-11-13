CREATE TYPE "PreparationStatus" AS ENUM ('PENDING', 'CLAIMED', 'COMPLETED', 'FAILED', 'NEEDS_REVIEW');
CREATE TYPE "ApplicationArtifactType" AS ENUM ('TAILORED_CV', 'COVER_LETTER');

ALTER TABLE "Application" ADD COLUMN "reviewedAt" TIMESTAMP(3);

CREATE TABLE "ApplicationPreparation" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "candidateProfileVersion" INTEGER NOT NULL,
  "jobContentHash" TEXT NOT NULL,
  "status" "PreparationStatus" NOT NULL DEFAULT 'PENDING',
  "instructions" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "leaseTokenHash" TEXT,
  "leaseExpiresAt" TIMESTAMP(3),
  "lastError" TEXT,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationPreparation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ApplicationArtifact" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "preparationId" UUID NOT NULL,
  "type" "ApplicationArtifactType" NOT NULL,
  "format" TEXT NOT NULL DEFAULT 'markdown',
  "content" TEXT NOT NULL,
  "structuredData" JSONB NOT NULL,
  "contentHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApplicationArtifact_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AIUsageLog" (
  "id" UUID NOT NULL,
  "preparationId" UUID NOT NULL,
  "operation" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "modelId" TEXT NOT NULL,
  "promptVersion" TEXT NOT NULL,
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "estimatedCost" DECIMAL(14,6),
  "durationMs" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AIUsageLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ApplicationNotification" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "preparationId" UUID NOT NULL,
  "channel" TEXT NOT NULL DEFAULT 'telegram',
  "target" TEXT NOT NULL,
  "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "leaseTokenHash" TEXT,
  "leaseExpiresAt" TIMESTAMP(3),
  "externalMessageId" TEXT,
  "lastError" TEXT,
  "sentAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationNotification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ApplicationPreparation_applicationId_version_key" ON "ApplicationPreparation"("applicationId", "version");
CREATE INDEX "ApplicationPreparation_status_createdAt_idx" ON "ApplicationPreparation"("status", "createdAt");
CREATE UNIQUE INDEX "ApplicationArtifact_preparationId_type_key" ON "ApplicationArtifact"("preparationId", "type");
CREATE INDEX "ApplicationArtifact_applicationId_type_createdAt_idx" ON "ApplicationArtifact"("applicationId", "type", "createdAt");
CREATE UNIQUE INDEX "ApplicationNotification_preparationId_channel_key" ON "ApplicationNotification"("preparationId", "channel");
CREATE INDEX "ApplicationNotification_status_createdAt_idx" ON "ApplicationNotification"("status", "createdAt");
CREATE INDEX "AIUsageLog_createdAt_provider_modelId_idx" ON "AIUsageLog"("createdAt", "provider", "modelId");
CREATE INDEX "AIUsageLog_preparationId_idx" ON "AIUsageLog"("preparationId");

ALTER TABLE "ApplicationPreparation" ADD CONSTRAINT "ApplicationPreparation_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationArtifact" ADD CONSTRAINT "ApplicationArtifact_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationArtifact" ADD CONSTRAINT "ApplicationArtifact_preparationId_fkey" FOREIGN KEY ("preparationId") REFERENCES "ApplicationPreparation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationNotification" ADD CONSTRAINT "ApplicationNotification_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApplicationNotification" ADD CONSTRAINT "ApplicationNotification_preparationId_fkey" FOREIGN KEY ("preparationId") REFERENCES "ApplicationPreparation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AIUsageLog" ADD CONSTRAINT "AIUsageLog_preparationId_fkey" FOREIGN KEY ("preparationId") REFERENCES "ApplicationPreparation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

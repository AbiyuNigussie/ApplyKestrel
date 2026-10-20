CREATE TYPE "DeterministicOutcome" AS ENUM ('ELIGIBLE', 'SKIPPED');
CREATE TYPE "ExclusionReasonType" AS ENUM ('FILTER', 'USER_DISMISSED');
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'CLAIMED', 'SENT', 'FAILED', 'DISMISSED');

ALTER TABLE "Candidate"
  ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "notificationsEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "telegramTarget" TEXT;

CREATE TABLE "CandidateEducation" (
  "id" UUID NOT NULL,
  "candidateId" UUID NOT NULL,
  "institution" TEXT NOT NULL,
  "degree" TEXT,
  "field" TEXT,
  "description" TEXT,
  "startedAt" TIMESTAMP(3),
  "endedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CandidateEducation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CandidateEducation_candidateId_startedAt_idx" ON "CandidateEducation"("candidateId", "startedAt");
ALTER TABLE "CandidateEducation" ADD CONSTRAINT "CandidateEducation_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP INDEX "JobMatch_candidateId_jobId_profileVersion_jobContentHash_model_promptVersion_key";
DROP INDEX "JobMatch_candidateId_score_idx";
ALTER TABLE "JobMatch"
  ADD COLUMN "rulesVersion" TEXT NOT NULL DEFAULT 'deterministic-v1',
  ADD COLUMN "outcome" "DeterministicOutcome" NOT NULL DEFAULT 'ELIGIBLE',
  ADD COLUMN "fitSignals" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "rejectionReasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "details" JSONB,
  DROP COLUMN "provider",
  DROP COLUMN "model",
  DROP COLUMN "promptVersion",
  DROP COLUMN "score",
  DROP COLUMN "missingSkills",
  DROP COLUMN "reasoning";
UPDATE "JobMatch" SET "outcome" = 'SKIPPED' WHERE "recommendation" = 'SKIP';
ALTER TABLE "JobMatch" DROP COLUMN "recommendation";
ALTER TABLE "JobMatch" ALTER COLUMN "rulesVersion" DROP DEFAULT;
DELETE FROM "JobMatch" older USING "JobMatch" newer
WHERE older.ctid < newer.ctid
  AND older."candidateId" = newer."candidateId"
  AND older."jobId" = newer."jobId"
  AND older."profileVersion" = newer."profileVersion"
  AND older."jobContentHash" = newer."jobContentHash"
  AND older."rulesVersion" = newer."rulesVersion";
CREATE UNIQUE INDEX "JobMatch_candidateId_jobId_profileVersion_jobContentHash_rulesVersion_key" ON "JobMatch"("candidateId", "jobId", "profileVersion", "jobContentHash", "rulesVersion");
CREATE INDEX "JobMatch_candidateId_outcome_updatedAt_idx" ON "JobMatch"("candidateId", "outcome", "updatedAt");
DROP TYPE "MatchRecommendation";

CREATE TABLE "CandidateJobExclusion" (
  "id" UUID NOT NULL,
  "candidateId" UUID NOT NULL,
  "jobId" UUID NOT NULL,
  "reasonType" "ExclusionReasonType" NOT NULL,
  "reasons" TEXT[] NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CandidateJobExclusion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CandidateJobExclusion_candidateId_jobId_key" ON "CandidateJobExclusion"("candidateId", "jobId");
CREATE INDEX "CandidateJobExclusion_candidateId_reasonType_createdAt_idx" ON "CandidateJobExclusion"("candidateId", "reasonType", "createdAt");
ALTER TABLE "CandidateJobExclusion" ADD CONSTRAINT "CandidateJobExclusion_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CandidateJobExclusion" ADD CONSTRAINT "CandidateJobExclusion_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "JobNotification" (
  "id" UUID NOT NULL,
  "candidateId" UUID NOT NULL,
  "jobId" UUID NOT NULL,
  "matchId" UUID NOT NULL,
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
  "dismissedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobNotification_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "JobNotification_candidateId_jobId_channel_key" ON "JobNotification"("candidateId", "jobId", "channel");
CREATE INDEX "JobNotification_status_createdAt_idx" ON "JobNotification"("status", "createdAt");
CREATE INDEX "JobNotification_candidateId_status_idx" ON "JobNotification"("candidateId", "status");
ALTER TABLE "JobNotification" ADD CONSTRAINT "JobNotification_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobNotification" ADD CONSTRAINT "JobNotification_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobNotification" ADD CONSTRAINT "JobNotification_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "JobMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AgentExecution" ADD COLUMN "candidateId" UUID;
CREATE INDEX "AgentExecution_candidateId_operation_requestedAt_idx" ON "AgentExecution"("candidateId", "operation", "requestedAt");
ALTER TABLE "AgentExecution" ADD CONSTRAINT "AgentExecution_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DROP TABLE "AIUsageLog";

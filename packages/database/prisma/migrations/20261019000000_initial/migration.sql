CREATE TYPE "JobStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'REMOVED', 'UNKNOWN');
CREATE TYPE "ApplicationMethod" AS ENUM ('EMAIL', 'EXTERNAL_URL', 'PLATFORM', 'UNKNOWN');
CREATE TYPE "ApplicationStatus" AS ENUM ('DISCOVERED', 'MATCHED', 'APPROVED', 'PREPARED', 'SUBMITTING', 'SUBMITTED', 'FAILED', 'SKIPPED', 'NEEDS_REVIEW');
CREATE TYPE "ExecutionStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED', 'DEFERRED');
CREATE TYPE "MatchRecommendation" AS ENUM ('APPLY', 'REVIEW', 'SKIP');

CREATE TABLE "Candidate" (
  "id" UUID NOT NULL,
  "profileVersion" INTEGER NOT NULL DEFAULT 1,
  "displayName" TEXT NOT NULL,
  "personalInfoEncrypted" BYTEA,
  "professionalSummary" TEXT,
  "preferredRoles" TEXT[] NOT NULL,
  "preferredLocations" TEXT[] NOT NULL,
  "remotePreference" TEXT,
  "minimumSalary" DECIMAL(14,2),
  "salaryCurrency" VARCHAR(3),
  "cvReferences" JSONB,
  "applicationPreferences" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Candidate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CandidateSkill" (
  "id" UUID NOT NULL, "candidateId" UUID NOT NULL, "name" TEXT NOT NULL, "proficiency" TEXT,
  "years" DECIMAL(4,1), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CandidateSkill_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CandidateExperience" (
  "id" UUID NOT NULL, "candidateId" UUID NOT NULL, "company" TEXT NOT NULL, "title" TEXT NOT NULL,
  "description" TEXT, "skills" TEXT[] NOT NULL, "startedAt" TIMESTAMP(3), "endedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CandidateExperience_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "JobSource" (
  "id" UUID NOT NULL, "key" TEXT NOT NULL, "name" TEXT NOT NULL, "baseUrl" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false, "config" JSONB, "lastCompletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobSource_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Job" (
  "id" UUID NOT NULL, "sourceId" UUID NOT NULL, "externalId" TEXT, "dedupeKey" TEXT NOT NULL,
  "canonicalUrl" TEXT NOT NULL, "applicationUrl" TEXT, "applicationEmail" TEXT,
  "applicationMethod" "ApplicationMethod" NOT NULL DEFAULT 'UNKNOWN', "title" TEXT NOT NULL,
  "company" TEXT, "location" TEXT, "employmentType" TEXT, "workplaceType" TEXT,
  "categories" TEXT[] NOT NULL, "description" TEXT NOT NULL, "requirements" TEXT, "salaryText" TEXT,
  "publishedAt" TIMESTAMP(3), "expiresAt" TIMESTAMP(3),
  "firstDiscoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "missedRuns" INTEGER NOT NULL DEFAULT 0, "status" "JobStatus" NOT NULL DEFAULT 'ACTIVE', "contentHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "JobSnapshot" (
  "id" UUID NOT NULL, "jobId" UUID NOT NULL, "executionId" UUID, "contentHash" TEXT NOT NULL,
  "rawPayload" JSONB NOT NULL, "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "JobSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "JobMatch" (
  "id" UUID NOT NULL, "candidateId" UUID NOT NULL, "jobId" UUID NOT NULL, "profileVersion" INTEGER NOT NULL,
  "jobContentHash" TEXT NOT NULL, "provider" TEXT NOT NULL, "model" TEXT NOT NULL, "promptVersion" TEXT NOT NULL,
  "score" INTEGER NOT NULL, "matchedSkills" TEXT[] NOT NULL, "missingSkills" TEXT[] NOT NULL,
  "reasoning" TEXT NOT NULL, "recommendation" "MatchRecommendation" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "JobMatch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Application" (
  "id" UUID NOT NULL, "candidateId" UUID NOT NULL, "jobId" UUID NOT NULL, "method" "ApplicationMethod" NOT NULL,
  "status" "ApplicationStatus" NOT NULL DEFAULT 'DISCOVERED', "coverLetter" TEXT, "selectedCvReference" TEXT,
  "errorCode" TEXT, "errorDetails" JSONB, "submissionConfirmation" TEXT, "submittedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Application_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ApplicationAttempt" (
  "id" UUID NOT NULL, "applicationId" UUID NOT NULL, "idempotencyKey" TEXT NOT NULL,
  "status" "ApplicationStatus" NOT NULL, "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3), "errorCode" TEXT, "errorDetails" JSONB, "confirmation" TEXT,
  CONSTRAINT "ApplicationAttempt_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AgentExecution" (
  "id" UUID NOT NULL, "sourceId" UUID, "operation" TEXT NOT NULL, "queueJobId" TEXT,
  "status" "ExecutionStatus" NOT NULL DEFAULT 'QUEUED', "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMP(3), "completedAt" TIMESTAMP(3), "stats" JSONB, "errorCode" TEXT, "errorDetails" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AgentExecution_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AIUsageLog" (
  "id" UUID NOT NULL, "executionId" UUID, "operationType" TEXT NOT NULL, "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL, "inputTokens" INTEGER NOT NULL, "outputTokens" INTEGER NOT NULL,
  "estimatedCost" DECIMAL(12,6) NOT NULL, "durationMs" INTEGER NOT NULL, "status" "ExecutionStatus" NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AIUsageLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CandidateSkill_candidateId_name_key" ON "CandidateSkill"("candidateId", "name");
CREATE INDEX "CandidateSkill_name_idx" ON "CandidateSkill"("name");
CREATE INDEX "CandidateExperience_candidateId_startedAt_idx" ON "CandidateExperience"("candidateId", "startedAt");
CREATE UNIQUE INDEX "JobSource_key_key" ON "JobSource"("key");
CREATE UNIQUE INDEX "Job_sourceId_dedupeKey_key" ON "Job"("sourceId", "dedupeKey");
CREATE INDEX "Job_sourceId_externalId_idx" ON "Job"("sourceId", "externalId");
CREATE INDEX "Job_status_lastSeenAt_idx" ON "Job"("status", "lastSeenAt");
CREATE INDEX "Job_firstDiscoveredAt_idx" ON "Job"("firstDiscoveredAt");
CREATE UNIQUE INDEX "JobSnapshot_jobId_contentHash_key" ON "JobSnapshot"("jobId", "contentHash");
CREATE INDEX "JobSnapshot_executionId_idx" ON "JobSnapshot"("executionId");
CREATE UNIQUE INDEX "JobMatch_candidateId_jobId_profileVersion_jobContentHash_model_promptVersion_key" ON "JobMatch"("candidateId", "jobId", "profileVersion", "jobContentHash", "model", "promptVersion");
CREATE INDEX "JobMatch_candidateId_score_idx" ON "JobMatch"("candidateId", "score");
CREATE UNIQUE INDEX "Application_candidateId_jobId_key" ON "Application"("candidateId", "jobId");
CREATE INDEX "Application_status_updatedAt_idx" ON "Application"("status", "updatedAt");
CREATE UNIQUE INDEX "ApplicationAttempt_idempotencyKey_key" ON "ApplicationAttempt"("idempotencyKey");
CREATE INDEX "ApplicationAttempt_applicationId_startedAt_idx" ON "ApplicationAttempt"("applicationId", "startedAt");
CREATE UNIQUE INDEX "AgentExecution_queueJobId_key" ON "AgentExecution"("queueJobId");
CREATE INDEX "AgentExecution_operation_status_requestedAt_idx" ON "AgentExecution"("operation", "status", "requestedAt");
CREATE INDEX "AIUsageLog_createdAt_operationType_idx" ON "AIUsageLog"("createdAt", "operationType");
CREATE INDEX "AIUsageLog_provider_model_idx" ON "AIUsageLog"("provider", "model");

ALTER TABLE "CandidateSkill" ADD CONSTRAINT "CandidateSkill_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CandidateExperience" ADD CONSTRAINT "CandidateExperience_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Job" ADD CONSTRAINT "Job_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "JobSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "JobSnapshot" ADD CONSTRAINT "JobSnapshot_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobSnapshot" ADD CONSTRAINT "JobSnapshot_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "AgentExecution"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "JobMatch" ADD CONSTRAINT "JobMatch_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JobMatch" ADD CONSTRAINT "JobMatch_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Application" ADD CONSTRAINT "Application_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Candidate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Application" ADD CONSTRAINT "Application_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "Job"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ApplicationAttempt" ADD CONSTRAINT "ApplicationAttempt_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AgentExecution" ADD CONSTRAINT "AgentExecution_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "JobSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "AIUsageLog" ADD CONSTRAINT "AIUsageLog_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "AgentExecution"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "SubmissionStatus" AS ENUM ('PENDING', 'CLAIMED', 'AWAITING_INPUT', 'AWAITING_CONFIRMATION', 'CONFIRMED', 'SUBMITTING', 'SUBMITTED', 'FAILED', 'NEEDS_REVIEW', 'CANCELLED');
CREATE TYPE "SubmissionPhase" AS ENUM ('PREPARE', 'EXECUTE');
CREATE TYPE "SubmissionNotificationKind" AS ENUM ('PREVIEW', 'INPUT_REQUIRED', 'RESULT');
ALTER TYPE "ApplicationArtifactType" ADD VALUE 'TAILORED_CV_PDF';
ALTER TYPE "ApplicationArtifactType" ADD VALUE 'COVER_LETTER_PDF';

ALTER TABLE "ApplicationAttempt"
  ADD COLUMN "attemptNumber" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "submissionStatus" "SubmissionStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "phase" "SubmissionPhase" NOT NULL DEFAULT 'PREPARE',
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "leaseTokenHash" TEXT,
  ADD COLUMN "leaseExpiresAt" TIMESTAMP(3),
  ADD COLUMN "preview" JSONB,
  ADD COLUMN "answers" JSONB,
  ADD COLUMN "confirmedAt" TIMESTAMP(3),
  ADD COLUMN "externalReference" TEXT,
  ADD COLUMN "confirmationUrl" TEXT,
  ADD COLUMN "lastError" TEXT;

WITH numbered AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "applicationId" ORDER BY "startedAt", "id") AS number
  FROM "ApplicationAttempt"
)
UPDATE "ApplicationAttempt" AS attempt
SET "attemptNumber" = numbered.number
FROM numbered
WHERE attempt."id" = numbered."id";

CREATE UNIQUE INDEX "ApplicationAttempt_applicationId_attemptNumber_key" ON "ApplicationAttempt"("applicationId", "attemptNumber");
CREATE INDEX "ApplicationAttempt_submissionStatus_phase_startedAt_idx" ON "ApplicationAttempt"("submissionStatus", "phase", "startedAt");

CREATE TABLE "SubmissionNotification" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "applicationId" UUID NOT NULL,
  "attemptId" UUID NOT NULL,
  "kind" "SubmissionNotificationKind" NOT NULL,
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
  CONSTRAINT "SubmissionNotification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubmissionNotification_attemptId_kind_channel_key" ON "SubmissionNotification"("attemptId", "kind", "channel");
CREATE INDEX "SubmissionNotification_status_createdAt_idx" ON "SubmissionNotification"("status", "createdAt");
ALTER TABLE "SubmissionNotification" ADD CONSTRAINT "SubmissionNotification_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubmissionNotification" ADD CONSTRAINT "SubmissionNotification_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "ApplicationAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;

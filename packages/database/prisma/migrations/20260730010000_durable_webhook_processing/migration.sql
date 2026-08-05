ALTER TABLE "ProcessedWebhookEvent"
ADD COLUMN "streamKey" TEXT,
ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "lockedAt" TIMESTAMPTZ(3),
ADD COLUMN "lockedBy" TEXT,
ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX "ProcessedWebhookEvent_status_availableAt_idx"
ON "ProcessedWebhookEvent"("status", "availableAt");

CREATE INDEX "ProcessedWebhookEvent_streamKey_processedAt_idx"
ON "ProcessedWebhookEvent"("streamKey", "processedAt");

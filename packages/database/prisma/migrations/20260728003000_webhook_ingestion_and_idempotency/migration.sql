ALTER TABLE "ProcessedWebhookEvent"
  ADD COLUMN "eventType" TEXT NOT NULL DEFAULT 'unknown',
  ADD COLUMN "duplicateCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastReceivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX "WhatsAppInstance_provider_externalInstanceId_key"
  ON "WhatsAppInstance"("provider", "externalInstanceId");

CREATE INDEX "ProcessedWebhookEvent_organizationId_eventType_idx"
  ON "ProcessedWebhookEvent"("organizationId", "eventType");

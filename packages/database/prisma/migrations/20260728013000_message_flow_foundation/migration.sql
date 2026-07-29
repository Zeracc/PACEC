CREATE TYPE "MessageStatus" AS ENUM ('PENDING', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'FAILED');
CREATE TYPE "WebhookProcessingStatus" AS ENUM ('RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED');
ALTER TYPE "OutboxStatus" ADD VALUE IF NOT EXISTS 'DEAD_LETTER';

ALTER TABLE "Contact"
  ADD COLUMN "optedOutAt" TIMESTAMPTZ(3),
  ADD COLUMN "optOutReason" TEXT;

ALTER TABLE "WhatsAppInstance"
  ADD COLUMN "connectionStatus" TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "connectedAt" TIMESTAMPTZ(3);

ALTER TABLE "Conversation"
  ADD COLUMN "automationState" TEXT NOT NULL DEFAULT 'NEW',
  ADD COLUMN "automationPausedAt" TIMESTAMPTZ(3),
  ADD COLUMN "automationPausedById" UUID,
  ADD COLUMN "automationPauseReason" TEXT,
  ADD COLUMN "humanRequestedAt" TIMESTAMPTZ(3),
  ADD COLUMN "humanRequestReason" TEXT,
  ADD COLUMN "unreadCount" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Message"
  ADD COLUMN "clientMessageId" TEXT,
  ADD COLUMN "createdByUserId" UUID,
  ADD COLUMN "status" "MessageStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "providerTimestamp" TIMESTAMPTZ(3),
  ADD COLUMN "failedAt" TIMESTAMPTZ(3),
  ADD COLUMN "failureCode" TEXT;

ALTER TABLE "OutboxMessage"
  ADD COLUMN "messageId" UUID,
  ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "lockedAt" TIMESTAMPTZ(3),
  ADD COLUMN "lockedBy" TEXT;

ALTER TABLE "FollowUp"
  ADD COLUMN "cancellationReason" TEXT;

ALTER TABLE "ProcessedWebhookEvent"
  ADD COLUMN "normalizedEvent" JSONB,
  ADD COLUMN "status" "WebhookProcessingStatus" NOT NULL DEFAULT 'RECEIVED',
  ADD COLUMN "lastError" TEXT,
  ADD COLUMN "processingStartedAt" TIMESTAMPTZ(3),
  ADD COLUMN "processingCompletedAt" TIMESTAMPTZ(3);

CREATE UNIQUE INDEX "Message_organizationId_clientMessageId_key"
  ON "Message"("organizationId", "clientMessageId");
CREATE UNIQUE INDEX "OutboxMessage_messageId_key" ON "OutboxMessage"("messageId");
CREATE UNIQUE INDEX "Conversation_one_active_per_contact_instance_key"
  ON "Conversation"("organizationId", "contactId", "whatsappInstanceId")
  WHERE "status" IN ('OPEN', 'PENDING');

ALTER TABLE "Conversation"
  ADD CONSTRAINT "Conversation_automationPausedById_fkey"
  FOREIGN KEY ("automationPausedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Message"
  ADD CONSTRAINT "Message_createdByUserId_fkey"
  FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OutboxMessage"
  ADD CONSTRAINT "OutboxMessage_messageId_fkey"
  FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

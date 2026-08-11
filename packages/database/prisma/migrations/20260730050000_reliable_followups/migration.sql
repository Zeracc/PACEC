ALTER TYPE "FollowUpStatus" ADD VALUE 'QUEUED' AFTER 'PROCESSING';

ALTER TABLE "FollowUp"
ADD COLUMN "appointmentId" UUID,
ADD COLUMN "messageId" UUID,
ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'LEAD_NURTURE',
ADD COLUMN "deduplicationKey" TEXT;

CREATE UNIQUE INDEX "FollowUp_messageId_key"
ON "FollowUp"("messageId");

CREATE UNIQUE INDEX "FollowUp_deduplicationKey_key"
ON "FollowUp"("deduplicationKey");

CREATE INDEX "FollowUp_appointmentId_status_scheduledAt_idx"
ON "FollowUp"("appointmentId", "status", "scheduledAt");

ALTER TABLE "FollowUp"
ADD CONSTRAINT "FollowUp_appointmentId_fkey"
FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "FollowUp"
ADD CONSTRAINT "FollowUp_messageId_fkey"
FOREIGN KEY ("messageId") REFERENCES "Message"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

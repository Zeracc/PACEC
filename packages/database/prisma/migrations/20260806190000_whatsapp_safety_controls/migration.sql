CREATE TYPE "WhatsAppConsentAction" AS ENUM ('GRANTED', 'REVOKED');
CREATE TYPE "WhatsAppConsentCategory" AS ENUM ('SERVICE', 'UTILITY', 'MARKETING');
CREATE TYPE "WhatsAppCircuitState" AS ENUM ('CLOSED', 'OPEN', 'HALF_OPEN');

ALTER TABLE "WhatsAppInstance"
  ADD COLUMN "qualityCircuitState" "WhatsAppCircuitState" NOT NULL DEFAULT 'CLOSED',
  ADD COLUMN "qualityCircuitOpenedAt" TIMESTAMPTZ(3),
  ADD COLUMN "qualityCircuitReason" TEXT,
  ADD COLUMN "qualityWindowStartedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "qualityConsecutiveFailures" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "qualityLastFailureAt" TIMESTAMPTZ(3),
  ADD COLUMN "qualityLastSuccessAt" TIMESTAMPTZ(3);

CREATE TABLE "WhatsAppConsent" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "contactId" UUID NOT NULL,
  "recordedByUserId" UUID,
  "action" "WhatsAppConsentAction" NOT NULL,
  "source" TEXT NOT NULL,
  "categories" "WhatsAppConsentCategory"[] NOT NULL,
  "evidence" TEXT,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "WhatsAppConsent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WhatsAppConsent_organizationId_contactId_occurredAt_idx"
  ON "WhatsAppConsent"("organizationId", "contactId", "occurredAt");
CREATE INDEX "WhatsAppConsent_organizationId_action_occurredAt_idx"
  ON "WhatsAppConsent"("organizationId", "action", "occurredAt");

ALTER TABLE "WhatsAppConsent"
  ADD CONSTRAINT "WhatsAppConsent_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WhatsAppConsent"
  ADD CONSTRAINT "WhatsAppConsent_contactId_fkey"
  FOREIGN KEY ("contactId") REFERENCES "Contact"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WhatsAppConsent"
  ADD CONSTRAINT "WhatsAppConsent_recordedByUserId_fkey"
  FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

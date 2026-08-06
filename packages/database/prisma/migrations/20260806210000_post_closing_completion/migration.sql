CREATE TYPE "PaymentStatus" AS ENUM (
  'PENDING',
  'PAID',
  'EXPIRED',
  'CANCELED',
  'FAILED',
  'REFUNDED'
);

ALTER TABLE "Proposal"
  ADD COLUMN "scope" TEXT,
  ADD COLUMN "estimatedCompletionDays" INTEGER,
  ADD COLUMN "publicTokenHash" TEXT,
  ADD COLUMN "publicTokenExpiresAt" TIMESTAMPTZ(3),
  ADD CONSTRAINT "Proposal_estimated_days_positive" CHECK (
    "estimatedCompletionDays" IS NULL OR "estimatedCompletionDays" > 0
  );

CREATE UNIQUE INDEX "Proposal_publicTokenHash_key" ON "Proposal"("publicTokenHash");

CREATE TABLE "ProposalEvent" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "proposalId" UUID NOT NULL,
  "userId" UUID,
  "action" TEXT NOT NULL,
  "data" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProposalEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ProposalEvent_organizationId_proposalId_createdAt_idx"
  ON "ProposalEvent"("organizationId", "proposalId", "createdAt");

CREATE TABLE "Payment" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "proposalId" UUID NOT NULL,
  "saleId" UUID,
  "provider" TEXT NOT NULL,
  "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
  "currency" TEXT NOT NULL DEFAULT 'BRL',
  "amountInCents" INTEGER NOT NULL,
  "dueAt" TIMESTAMPTZ(3) NOT NULL,
  "externalReference" TEXT NOT NULL,
  "checkoutUrl" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "confirmedAt" TIMESTAMPTZ(3),
  "canceledAt" TIMESTAMPTZ(3),
  "failedAt" TIMESTAMPTZ(3),
  "refundedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Payment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Payment_amount_nonnegative" CHECK ("amountInCents" >= 0)
);

CREATE UNIQUE INDEX "Payment_provider_externalReference_key"
  ON "Payment"("provider", "externalReference");
CREATE UNIQUE INDEX "Payment_organizationId_idempotencyKey_key"
  ON "Payment"("organizationId", "idempotencyKey");
CREATE INDEX "Payment_organizationId_status_dueAt_idx"
  ON "Payment"("organizationId", "status", "dueAt");
CREATE INDEX "Payment_proposalId_createdAt_idx"
  ON "Payment"("proposalId", "createdAt");

CREATE TABLE "PaymentWebhookEvent" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "paymentId" UUID,
  "provider" TEXT NOT NULL,
  "externalEventId" TEXT NOT NULL,
  "payload" JSONB,
  "processedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentWebhookEvent_provider_externalEventId_key"
  ON "PaymentWebhookEvent"("provider", "externalEventId");
CREATE INDEX "PaymentWebhookEvent_organizationId_createdAt_idx"
  ON "PaymentWebhookEvent"("organizationId", "createdAt");

ALTER TABLE "BusinessProcess"
  ALTER COLUMN "status" SET DEFAULT 'AWAITING_DOCUMENTS',
  ADD COLUMN "corporateData" JSONB;

ALTER TABLE "ProcessChecklistItem"
  ADD COLUMN "responsibleId" UUID,
  ADD COLUMN "reviewStartedAt" TIMESTAMPTZ(3),
  ADD COLUMN "approvedAt" TIMESTAMPTZ(3),
  ADD COLUMN "rejectedAt" TIMESTAMPTZ(3),
  ADD COLUMN "notes" TEXT,
  ADD COLUMN "rejectionReason" TEXT;

ALTER TABLE "MessageMedia"
  ADD COLUMN "sha256" TEXT,
  ADD COLUMN "source" TEXT NOT NULL DEFAULT 'WHATSAPP',
  ADD COLUMN "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "ProposalEvent" ADD CONSTRAINT "ProposalEvent_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProposalEvent" ADD CONSTRAINT "ProposalEvent_proposalId_fkey"
  FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProposalEvent" ADD CONSTRAINT "ProposalEvent_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_proposalId_fkey"
  FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PaymentWebhookEvent" ADD CONSTRAINT "PaymentWebhookEvent_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentWebhookEvent" ADD CONSTRAINT "PaymentWebhookEvent_paymentId_fkey"
  FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ProcessChecklistItem" ADD CONSTRAINT "ProcessChecklistItem_responsibleId_fkey"
  FOREIGN KEY ("responsibleId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "ServiceBillingCycle" AS ENUM ('ONE_TIME', 'MONTHLY');
CREATE TYPE "ProposalStatus" AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELED');
CREATE TYPE "SaleStatus" AS ENUM ('CONFIRMED', 'CANCELED', 'REFUNDED');
CREATE TYPE "SalePaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'REFUNDED');
CREATE TYPE "LeadDocumentStatus" AS ENUM ('RECEIVED', 'VALIDATED', 'REJECTED');
CREATE TYPE "OcrProcessingStatus" AS ENUM ('NOT_REQUESTED', 'PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

CREATE TABLE "ServicePrice" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "serviceId" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "amountInCents" INTEGER NOT NULL,
  "setupFeeInCents" INTEGER NOT NULL DEFAULT 0,
  "currency" TEXT NOT NULL DEFAULT 'BRL',
  "billingCycle" "ServiceBillingCycle" NOT NULL DEFAULT 'ONE_TIME',
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deactivatedAt" TIMESTAMPTZ(3),
  CONSTRAINT "ServicePrice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ServicePrice_amount_nonnegative" CHECK ("amountInCents" >= 0),
  CONSTRAINT "ServicePrice_setup_fee_nonnegative" CHECK ("setupFeeInCents" >= 0)
);

CREATE TABLE "Proposal" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "serviceId" UUID NOT NULL,
  "servicePriceId" UUID,
  "status" "ProposalStatus" NOT NULL DEFAULT 'DRAFT',
  "currency" TEXT NOT NULL DEFAULT 'BRL',
  "amountInCents" INTEGER NOT NULL,
  "setupFeeInCents" INTEGER NOT NULL DEFAULT 0,
  "discountInCents" INTEGER NOT NULL DEFAULT 0,
  "firstChargeAmountInCents" INTEGER NOT NULL,
  "billingCycle" "ServiceBillingCycle" NOT NULL,
  "notes" TEXT,
  "validUntil" TIMESTAMPTZ(3),
  "sentAt" TIMESTAMPTZ(3),
  "acceptedAt" TIMESTAMPTZ(3),
  "rejectedAt" TIMESTAMPTZ(3),
  "canceledAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Proposal_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Proposal_amounts_nonnegative" CHECK (
    "amountInCents" >= 0 AND "setupFeeInCents" >= 0 AND
    "discountInCents" >= 0 AND "firstChargeAmountInCents" >= 0
  )
);

CREATE TABLE "Sale" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "proposalId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "serviceId" UUID NOT NULL,
  "status" "SaleStatus" NOT NULL DEFAULT 'CONFIRMED',
  "paymentStatus" "SalePaymentStatus" NOT NULL DEFAULT 'PENDING',
  "currency" TEXT NOT NULL DEFAULT 'BRL',
  "firstChargeAmountInCents" INTEGER NOT NULL,
  "recurringAmountInCents" INTEGER NOT NULL,
  "setupFeeInCents" INTEGER NOT NULL DEFAULT 0,
  "billingCycle" "ServiceBillingCycle" NOT NULL,
  "soldAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paidAt" TIMESTAMPTZ(3),
  "canceledAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Sale_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Sale_amounts_nonnegative" CHECK (
    "firstChargeAmountInCents" >= 0 AND "recurringAmountInCents" >= 0 AND
    "setupFeeInCents" >= 0
  )
);

CREATE TABLE "LeadDocument" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "messageMediaId" UUID,
  "documentType" TEXT NOT NULL,
  "status" "LeadDocumentStatus" NOT NULL DEFAULT 'RECEIVED',
  "ocrStatus" "OcrProcessingStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
  "ocrProvider" TEXT,
  "extractedText" TEXT,
  "extractedData" JSONB,
  "confidence" DOUBLE PRECISION,
  "ocrProcessedAt" TIMESTAMPTZ(3),
  "reviewNotes" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "LeadDocument_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeadDocument_confidence_range" CHECK (
    "confidence" IS NULL OR ("confidence" >= 0 AND "confidence" <= 1)
  )
);

CREATE UNIQUE INDEX "ServicePrice_serviceId_version_key" ON "ServicePrice"("serviceId", "version");
CREATE UNIQUE INDEX "ServicePrice_one_active_per_service" ON "ServicePrice"("serviceId") WHERE "isActive" = true;
CREATE INDEX "ServicePrice_organizationId_serviceId_isActive_idx" ON "ServicePrice"("organizationId", "serviceId", "isActive");
CREATE INDEX "Proposal_organizationId_status_createdAt_idx" ON "Proposal"("organizationId", "status", "createdAt");
CREATE INDEX "Proposal_leadId_createdAt_idx" ON "Proposal"("leadId", "createdAt");
CREATE UNIQUE INDEX "Sale_proposalId_key" ON "Sale"("proposalId");
CREATE INDEX "Sale_organizationId_status_soldAt_idx" ON "Sale"("organizationId", "status", "soldAt");
CREATE INDEX "Sale_leadId_soldAt_idx" ON "Sale"("leadId", "soldAt");
CREATE UNIQUE INDEX "LeadDocument_messageMediaId_key" ON "LeadDocument"("messageMediaId");
CREATE INDEX "LeadDocument_organizationId_leadId_status_idx" ON "LeadDocument"("organizationId", "leadId", "status");
CREATE INDEX "LeadDocument_ocrStatus_createdAt_idx" ON "LeadDocument"("ocrStatus", "createdAt");

ALTER TABLE "ServicePrice" ADD CONSTRAINT "ServicePrice_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServicePrice" ADD CONSTRAINT "ServicePrice_serviceId_fkey"
  FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_leadId_fkey"
  FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_serviceId_fkey"
  FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Proposal" ADD CONSTRAINT "Proposal_servicePriceId_fkey"
  FOREIGN KEY ("servicePriceId") REFERENCES "ServicePrice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_proposalId_fkey"
  FOREIGN KEY ("proposalId") REFERENCES "Proposal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_leadId_fkey"
  FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_serviceId_fkey"
  FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "LeadDocument" ADD CONSTRAINT "LeadDocument_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeadDocument" ADD CONSTRAINT "LeadDocument_leadId_fkey"
  FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeadDocument" ADD CONSTRAINT "LeadDocument_messageMediaId_fkey"
  FOREIGN KEY ("messageMediaId") REFERENCES "MessageMedia"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "CompanyOnboardingStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'COMPLETED');
CREATE TYPE "OnboardingDocumentType" AS ENUM ('IDENTITY', 'ADDRESS_PROOF');
CREATE TYPE "OnboardingDocumentStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'REPLACED');
CREATE TYPE "OnboardingIssueStatus" AS ENUM ('OPEN', 'RESOLVED');

CREATE TABLE "CompanyOnboarding" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "processId" UUID NOT NULL,
  "saleId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "publicTokenHash" TEXT NOT NULL,
  "publicTokenExpiresAt" TIMESTAMPTZ(3) NOT NULL,
  "status" "CompanyOnboardingStatus" NOT NULL DEFAULT 'PENDING',
  "desiredCompanyName" TEXT,
  "primaryActivity" TEXT,
  "secondaryActivities" JSONB,
  "businessAddress" TEXT,
  "businessCity" TEXT,
  "businessState" TEXT,
  "capitalSocialInCents" INTEGER,
  "observations" TEXT,
  "truthAcceptedAt" TIMESTAMPTZ(3),
  "submittedAt" TIMESTAMPTZ(3),
  "approvedAt" TIMESTAMPTZ(3),
  "completedAt" TIMESTAMPTZ(3),
  "lastActivityAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "CompanyOnboarding_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OnboardingPartner" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "onboardingId" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "cpf" TEXT NOT NULL,
  "rg" TEXT NOT NULL,
  "maritalStatus" TEXT NOT NULL,
  "profession" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "residentialAddress" TEXT NOT NULL,
  "participationBasisPoints" INTEGER NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "OnboardingPartner_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OnboardingDocument" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "onboardingId" UUID NOT NULL,
  "partnerId" UUID NOT NULL,
  "messageMediaId" UUID NOT NULL,
  "leadDocumentId" UUID NOT NULL,
  "type" "OnboardingDocumentType" NOT NULL,
  "status" "OnboardingDocumentStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "isCurrent" BOOLEAN NOT NULL DEFAULT true,
  "fileName" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "sha256" TEXT NOT NULL,
  "rejectionReason" TEXT,
  "replacedAt" TIMESTAMPTZ(3),
  "reviewedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "OnboardingDocument_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OnboardingIssue" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "onboardingId" UUID NOT NULL,
  "partnerId" UUID,
  "documentId" UUID,
  "fieldKey" TEXT,
  "description" TEXT NOT NULL,
  "status" "OnboardingIssueStatus" NOT NULL DEFAULT 'OPEN',
  "requestedByUserId" UUID,
  "resolvedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "OnboardingIssue_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OnboardingHistory" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "onboardingId" UUID NOT NULL,
  "userId" UUID,
  "actorType" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "metadata" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OnboardingHistory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CompanyOnboarding_processId_key" ON "CompanyOnboarding"("processId");
CREATE UNIQUE INDEX "CompanyOnboarding_saleId_key" ON "CompanyOnboarding"("saleId");
CREATE UNIQUE INDEX "CompanyOnboarding_publicTokenHash_key" ON "CompanyOnboarding"("publicTokenHash");
CREATE INDEX "CompanyOnboarding_organizationId_status_updatedAt_idx" ON "CompanyOnboarding"("organizationId", "status", "updatedAt");
CREATE INDEX "CompanyOnboarding_leadId_createdAt_idx" ON "CompanyOnboarding"("leadId", "createdAt");
CREATE UNIQUE INDEX "OnboardingPartner_onboardingId_cpf_key" ON "OnboardingPartner"("onboardingId", "cpf");
CREATE INDEX "OnboardingPartner_organizationId_onboardingId_position_idx" ON "OnboardingPartner"("organizationId", "onboardingId", "position");
CREATE UNIQUE INDEX "OnboardingDocument_messageMediaId_key" ON "OnboardingDocument"("messageMediaId");
CREATE UNIQUE INDEX "OnboardingDocument_leadDocumentId_key" ON "OnboardingDocument"("leadDocumentId");
CREATE UNIQUE INDEX "OnboardingDocument_current_partner_type_key" ON "OnboardingDocument"("partnerId", "type") WHERE "isCurrent" = true;
CREATE INDEX "OnboardingDocument_organizationId_onboardingId_isCurrent_idx" ON "OnboardingDocument"("organizationId", "onboardingId", "isCurrent");
CREATE INDEX "OnboardingDocument_partnerId_type_isCurrent_idx" ON "OnboardingDocument"("partnerId", "type", "isCurrent");
CREATE INDEX "OnboardingDocument_status_createdAt_idx" ON "OnboardingDocument"("status", "createdAt");
CREATE INDEX "OnboardingIssue_organizationId_onboardingId_status_idx" ON "OnboardingIssue"("organizationId", "onboardingId", "status");
CREATE INDEX "OnboardingHistory_organizationId_onboardingId_createdAt_idx" ON "OnboardingHistory"("organizationId", "onboardingId", "createdAt");

ALTER TABLE "CompanyOnboarding" ADD CONSTRAINT "CompanyOnboarding_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyOnboarding" ADD CONSTRAINT "CompanyOnboarding_processId_fkey" FOREIGN KEY ("processId") REFERENCES "BusinessProcess"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CompanyOnboarding" ADD CONSTRAINT "CompanyOnboarding_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CompanyOnboarding" ADD CONSTRAINT "CompanyOnboarding_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingPartner" ADD CONSTRAINT "OnboardingPartner_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingPartner" ADD CONSTRAINT "OnboardingPartner_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "CompanyOnboarding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingDocument" ADD CONSTRAINT "OnboardingDocument_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingDocument" ADD CONSTRAINT "OnboardingDocument_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "CompanyOnboarding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingDocument" ADD CONSTRAINT "OnboardingDocument_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "OnboardingPartner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingDocument" ADD CONSTRAINT "OnboardingDocument_messageMediaId_fkey" FOREIGN KEY ("messageMediaId") REFERENCES "MessageMedia"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OnboardingDocument" ADD CONSTRAINT "OnboardingDocument_leadDocumentId_fkey" FOREIGN KEY ("leadDocumentId") REFERENCES "LeadDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OnboardingIssue" ADD CONSTRAINT "OnboardingIssue_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingIssue" ADD CONSTRAINT "OnboardingIssue_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "CompanyOnboarding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingIssue" ADD CONSTRAINT "OnboardingIssue_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "OnboardingPartner"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingIssue" ADD CONSTRAINT "OnboardingIssue_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "OnboardingDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingIssue" ADD CONSTRAINT "OnboardingIssue_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "OnboardingHistory" ADD CONSTRAINT "OnboardingHistory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingHistory" ADD CONSTRAINT "OnboardingHistory_onboardingId_fkey" FOREIGN KEY ("onboardingId") REFERENCES "CompanyOnboarding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "OnboardingHistory" ADD CONSTRAINT "OnboardingHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "BusinessProcessStatus" AS ENUM (
  'DOCUMENTS_PENDING',
  'IN_PROGRESS',
  'WAITING_CLIENT',
  'WAITING_GOVERNMENT',
  'COMPLETED',
  'CANCELED'
);

CREATE TYPE "ProcessChecklistItemStatus" AS ENUM (
  'PENDING',
  'REQUESTED',
  'RECEIVED',
  'APPROVED',
  'REJECTED',
  'NOT_APPLICABLE'
);

CREATE TABLE "BusinessProcess" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "saleId" UUID,
  "serviceId" UUID NOT NULL,
  "responsibleId" UUID,
  "type" TEXT NOT NULL DEFAULT 'ABERTURA_DE_EMPRESA',
  "status" "BusinessProcessStatus" NOT NULL DEFAULT 'DOCUMENTS_PENDING',
  "deadlineAt" TIMESTAMPTZ(3),
  "notes" TEXT,
  "lastActivityAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "BusinessProcess_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProcessChecklistItem" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "processId" UUID NOT NULL,
  "requirementId" UUID,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isRequired" BOOLEAN NOT NULL DEFAULT true,
  "ocrEnabled" BOOLEAN NOT NULL DEFAULT false,
  "acceptedMimeTypes" JSONB,
  "position" INTEGER NOT NULL DEFAULT 0,
  "status" "ProcessChecklistItemStatus" NOT NULL DEFAULT 'PENDING',
  "requestedAt" TIMESTAMPTZ(3),
  "receivedAt" TIMESTAMPTZ(3),
  "completedAt" TIMESTAMPTZ(3),
  "dueAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ProcessChecklistItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProcessChecklistItem_position_nonnegative" CHECK ("position" >= 0)
);

CREATE TABLE "BusinessProcessHistory" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "processId" UUID NOT NULL,
  "userId" UUID,
  "action" TEXT NOT NULL,
  "before" JSONB,
  "after" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BusinessProcessHistory_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "LeadDocument"
  ADD COLUMN "processId" UUID,
  ADD COLUMN "checklistItemId" UUID,
  ADD COLUMN "personName" TEXT;

CREATE UNIQUE INDEX "BusinessProcess_saleId_key" ON "BusinessProcess"("saleId");
CREATE INDEX "BusinessProcess_organizationId_status_lastActivityAt_idx"
  ON "BusinessProcess"("organizationId", "status", "lastActivityAt");
CREATE INDEX "BusinessProcess_organizationId_responsibleId_status_idx"
  ON "BusinessProcess"("organizationId", "responsibleId", "status");
CREATE INDEX "BusinessProcess_leadId_createdAt_idx"
  ON "BusinessProcess"("leadId", "createdAt");
CREATE UNIQUE INDEX "ProcessChecklistItem_processId_code_key"
  ON "ProcessChecklistItem"("processId", "code");
CREATE INDEX "ProcessChecklistItem_organizationId_status_dueAt_idx"
  ON "ProcessChecklistItem"("organizationId", "status", "dueAt");
CREATE INDEX "ProcessChecklistItem_processId_position_idx"
  ON "ProcessChecklistItem"("processId", "position");
CREATE INDEX "BusinessProcessHistory_organizationId_processId_createdAt_idx"
  ON "BusinessProcessHistory"("organizationId", "processId", "createdAt");
CREATE INDEX "LeadDocument_processId_status_idx"
  ON "LeadDocument"("processId", "status");
CREATE INDEX "LeadDocument_checklistItemId_idx"
  ON "LeadDocument"("checklistItemId");

ALTER TABLE "BusinessProcess" ADD CONSTRAINT "BusinessProcess_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BusinessProcess" ADD CONSTRAINT "BusinessProcess_leadId_fkey"
  FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BusinessProcess" ADD CONSTRAINT "BusinessProcess_saleId_fkey"
  FOREIGN KEY ("saleId") REFERENCES "Sale"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BusinessProcess" ADD CONSTRAINT "BusinessProcess_serviceId_fkey"
  FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BusinessProcess" ADD CONSTRAINT "BusinessProcess_responsibleId_fkey"
  FOREIGN KEY ("responsibleId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ProcessChecklistItem" ADD CONSTRAINT "ProcessChecklistItem_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProcessChecklistItem" ADD CONSTRAINT "ProcessChecklistItem_processId_fkey"
  FOREIGN KEY ("processId") REFERENCES "BusinessProcess"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProcessChecklistItem" ADD CONSTRAINT "ProcessChecklistItem_requirementId_fkey"
  FOREIGN KEY ("requirementId") REFERENCES "ServiceDocumentRequirement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "BusinessProcessHistory" ADD CONSTRAINT "BusinessProcessHistory_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BusinessProcessHistory" ADD CONSTRAINT "BusinessProcessHistory_processId_fkey"
  FOREIGN KEY ("processId") REFERENCES "BusinessProcess"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BusinessProcessHistory" ADD CONSTRAINT "BusinessProcessHistory_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "LeadDocument" ADD CONSTRAINT "LeadDocument_processId_fkey"
  FOREIGN KEY ("processId") REFERENCES "BusinessProcess"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeadDocument" ADD CONSTRAINT "LeadDocument_checklistItemId_fkey"
  FOREIGN KEY ("checklistItemId") REFERENCES "ProcessChecklistItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

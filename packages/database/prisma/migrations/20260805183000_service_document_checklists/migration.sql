CREATE TABLE "ServiceDocumentRequirement" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "serviceId" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isRequired" BOOLEAN NOT NULL DEFAULT true,
  "ocrEnabled" BOOLEAN NOT NULL DEFAULT false,
  "acceptedMimeTypes" JSONB,
  "position" INTEGER NOT NULL DEFAULT 0,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "ServiceDocumentRequirement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ServiceDocumentRequirement_position_nonnegative" CHECK ("position" >= 0)
);

ALTER TABLE "LeadDocument" ADD COLUMN "requirementId" UUID;

CREATE UNIQUE INDEX "ServiceDocumentRequirement_serviceId_code_key"
  ON "ServiceDocumentRequirement"("serviceId", "code");
CREATE INDEX "ServiceDocumentRequirement_organizationId_serviceId_isActive_position_idx"
  ON "ServiceDocumentRequirement"("organizationId", "serviceId", "isActive", "position");
CREATE INDEX "LeadDocument_leadId_requirementId_idx"
  ON "LeadDocument"("leadId", "requirementId");

ALTER TABLE "ServiceDocumentRequirement"
  ADD CONSTRAINT "ServiceDocumentRequirement_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServiceDocumentRequirement"
  ADD CONSTRAINT "ServiceDocumentRequirement_serviceId_fkey"
  FOREIGN KEY ("serviceId") REFERENCES "Service"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeadDocument"
  ADD CONSTRAINT "LeadDocument_requirementId_fkey"
  FOREIGN KEY ("requirementId") REFERENCES "ServiceDocumentRequirement"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

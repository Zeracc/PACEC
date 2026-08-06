-- Persist professional-review alerts raised by the WhatsApp qualification flow.
CREATE TABLE "LeadAlert" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "category" TEXT NOT NULL,
  "severity" TEXT NOT NULL DEFAULT 'ATTENTION',
  "content" TEXT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'WHATSAPP',
  "resolvedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeadAlert_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeadAlert_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "LeadAlert_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "LeadAlert_organizationId_resolvedAt_createdAt_idx"
ON "LeadAlert"("organizationId", "resolvedAt", "createdAt");
CREATE INDEX "LeadAlert_leadId_createdAt_idx"
ON "LeadAlert"("leadId", "createdAt");

ALTER TABLE "Appointment" ADD COLUMN "meetingLocation" TEXT;

-- Insert the post-meeting stage without changing the meaning of existing stage ids.
UPDATE "PipelineStage"
SET "position" = "position" + 1000
WHERE "position" >= 5;

UPDATE "PipelineStage"
SET "position" = "position" - 999
WHERE "position" >= 1005;

INSERT INTO "PipelineStage" (
  "id", "organizationId", "pipelineId", "name", "position", "isFinal", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid(), p."organizationId", p."id", 'Reunião realizada', 5, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Pipeline" p
WHERE NOT EXISTS (
  SELECT 1 FROM "PipelineStage" stage
  WHERE stage."pipelineId" = p."id" AND stage."name" = 'Reunião realizada'
);

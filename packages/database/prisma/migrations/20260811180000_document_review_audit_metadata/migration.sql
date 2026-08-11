ALTER TABLE "LeadDocument"
  ADD COLUMN "reviewedByUserId" UUID,
  ADD COLUMN "reviewedAt" TIMESTAMPTZ(3);

ALTER TABLE "LeadDocument"
  ADD CONSTRAINT "LeadDocument_reviewedByUserId_fkey"
  FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "LeadDocument_organizationId_reviewedAt_idx"
  ON "LeadDocument"("organizationId", "reviewedAt");

-- Align the existing business-process migration with the Prisma relation.
ALTER TABLE "Proposal" ADD COLUMN "businessProcessId" UUID;

CREATE INDEX "Proposal_businessProcessId_idx"
ON "Proposal"("businessProcessId");

ALTER TABLE "Proposal"
ADD CONSTRAINT "Proposal_businessProcessId_fkey"
FOREIGN KEY ("businessProcessId") REFERENCES "BusinessProcess"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

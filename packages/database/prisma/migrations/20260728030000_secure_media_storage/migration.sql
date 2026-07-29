ALTER TABLE "MessageMedia"
  ALTER COLUMN "url" DROP NOT NULL,
  ADD COLUMN "providerMediaId" TEXT,
  ADD COLUMN "storageKey" TEXT,
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "errorCode" TEXT;

CREATE UNIQUE INDEX "MessageMedia_organizationId_providerMediaId_key"
  ON "MessageMedia"("organizationId", "providerMediaId");

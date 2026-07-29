-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'MANAGER';
ALTER TYPE "UserRole" ADD VALUE 'VIEWER';

-- AlterTable
ALTER TABLE "Session"
  ADD COLUMN "lastUsedAt" TIMESTAMPTZ(3),
  ADD COLUMN "replacedBySessionId" UUID,
  ADD COLUMN "revokedAt" TIMESTAMPTZ(3);

ALTER TABLE "User" ADD COLUMN "lastLoginAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX "Session_userId_revokedAt_idx" ON "Session"("userId", "revokedAt");
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

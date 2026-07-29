ALTER TABLE "Organization" ADD COLUMN "businessHours" JSONB;

CREATE TABLE "InternalNoteRevision" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "noteId" UUID NOT NULL,
  "editorId" UUID NOT NULL,
  "previousContent" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InternalNoteRevision_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Notification" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "type" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "readAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "InternalNoteRevision_organizationId_noteId_createdAt_idx"
  ON "InternalNoteRevision"("organizationId", "noteId", "createdAt");
CREATE INDEX "Notification_organizationId_userId_readAt_createdAt_idx"
  ON "Notification"("organizationId", "userId", "readAt", "createdAt");

ALTER TABLE "InternalNoteRevision"
  ADD CONSTRAINT "InternalNoteRevision_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InternalNoteRevision"
  ADD CONSTRAINT "InternalNoteRevision_noteId_fkey"
  FOREIGN KEY ("noteId") REFERENCES "InternalNote"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InternalNoteRevision"
  ADD CONSTRAINT "InternalNoteRevision_editorId_fkey"
  FOREIGN KEY ("editorId") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Notification"
  ADD CONSTRAINT "Notification_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Notification"
  ADD CONSTRAINT "Notification_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Organization"
  ADD COLUMN "postClosingFollowUpsEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "postClosingFollowUpSettings" JSONB;

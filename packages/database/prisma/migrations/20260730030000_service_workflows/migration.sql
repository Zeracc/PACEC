ALTER TABLE "Service"
ADD COLUMN "requiresMeeting" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "meetingDurationMinutes" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN "meetingLeadTimeHours" INTEGER NOT NULL DEFAULT 2;

ALTER TABLE "Conversation"
ADD COLUMN "automationContext" JSONB;

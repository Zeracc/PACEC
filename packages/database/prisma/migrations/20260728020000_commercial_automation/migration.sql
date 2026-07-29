ALTER TABLE "Organization" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo';
ALTER TABLE "Service" ADD COLUMN "qualificationFields" JSONB;
ALTER TABLE "Lead"
  ADD COLUMN "automationActive" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "wonAt" TIMESTAMPTZ(3),
  ADD COLUMN "lostAt" TIMESTAMPTZ(3),
  ADD COLUMN "lostReason" TEXT;
ALTER TABLE "Conversation"
  ADD COLUMN "automationFailureCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "FollowUp"
  ADD COLUMN "sequenceId" UUID,
  ADD COLUMN "stepPosition" INTEGER,
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  ADD COLUMN "lockedAt" TIMESTAMPTZ(3),
  ADD COLUMN "lockedBy" TEXT,
  ADD COLUMN "lastError" TEXT;

CREATE TABLE "MessageTemplate" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "content" TEXT NOT NULL,
  "variables" JSONB,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ConversationStateTransition" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "conversationId" UUID NOT NULL,
  "userId" UUID,
  "fromState" TEXT NOT NULL,
  "toState" TEXT NOT NULL,
  "reason" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConversationStateTransition_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "LeadHistory" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "userId" UUID,
  "action" TEXT NOT NULL,
  "before" JSONB,
  "after" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeadHistory_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "InternalNote" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "conversationId" UUID,
  "leadId" UUID,
  "authorId" UUID NOT NULL,
  "content" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "editedAt" TIMESTAMPTZ(3),
  CONSTRAINT "InternalNote_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "FollowUpSequence" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organizationId" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "eligibleStages" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "FollowUpSequence_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "FollowUpStep" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "sequenceId" UUID NOT NULL,
  "position" INTEGER NOT NULL,
  "delayMinutes" INTEGER NOT NULL,
  "templateCode" TEXT NOT NULL,
  CONSTRAINT "FollowUpStep_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MessageTemplate_organizationId_code_version_key" ON "MessageTemplate"("organizationId", "code", "version");
CREATE INDEX "MessageTemplate_organizationId_code_isActive_idx" ON "MessageTemplate"("organizationId", "code", "isActive");
CREATE INDEX "ConversationStateTransition_organizationId_conversationId_createdAt_idx" ON "ConversationStateTransition"("organizationId", "conversationId", "createdAt");
CREATE INDEX "LeadHistory_organizationId_leadId_createdAt_idx" ON "LeadHistory"("organizationId", "leadId", "createdAt");
CREATE INDEX "InternalNote_organizationId_conversationId_createdAt_idx" ON "InternalNote"("organizationId", "conversationId", "createdAt");
CREATE INDEX "InternalNote_organizationId_leadId_createdAt_idx" ON "InternalNote"("organizationId", "leadId", "createdAt");
CREATE UNIQUE INDEX "FollowUpSequence_organizationId_name_key" ON "FollowUpSequence"("organizationId", "name");
CREATE INDEX "FollowUpSequence_organizationId_isActive_idx" ON "FollowUpSequence"("organizationId", "isActive");
CREATE UNIQUE INDEX "FollowUpStep_sequenceId_position_key" ON "FollowUpStep"("sequenceId", "position");
CREATE UNIQUE INDEX "FollowUp_conversationId_sequenceId_stepPosition_key" ON "FollowUp"("conversationId", "sequenceId", "stepPosition");

ALTER TABLE "MessageTemplate" ADD CONSTRAINT "MessageTemplate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationStateTransition" ADD CONSTRAINT "ConversationStateTransition_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationStateTransition" ADD CONSTRAINT "ConversationStateTransition_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConversationStateTransition" ADD CONSTRAINT "ConversationStateTransition_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LeadHistory" ADD CONSTRAINT "LeadHistory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeadHistory" ADD CONSTRAINT "LeadHistory_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LeadHistory" ADD CONSTRAINT "LeadHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "InternalNote" ADD CONSTRAINT "InternalNote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InternalNote" ADD CONSTRAINT "InternalNote_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InternalNote" ADD CONSTRAINT "InternalNote_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InternalNote" ADD CONSTRAINT "InternalNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FollowUpSequence" ADD CONSTRAINT "FollowUpSequence_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FollowUpStep" ADD CONSTRAINT "FollowUpStep_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "FollowUpSequence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "FollowUpSequence"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TYPE "AppointmentStatus" AS ENUM (
  'SCHEDULED',
  'COMPLETED',
  'CANCELED',
  'NO_SHOW'
);

CREATE TABLE "Appointment" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "conversationId" UUID NOT NULL,
  "contactId" UUID NOT NULL,
  "serviceId" UUID NOT NULL,
  "assignedUserId" UUID,
  "startsAt" TIMESTAMPTZ(3) NOT NULL,
  "endsAt" TIMESTAMPTZ(3) NOT NULL,
  "timezone" TEXT NOT NULL,
  "status" "AppointmentStatus" NOT NULL DEFAULT 'SCHEDULED',
  "source" TEXT NOT NULL DEFAULT 'WHATSAPP',
  "externalCalendarEventId" TEXT,
  "meetingUrl" TEXT,
  "notes" TEXT,
  "canceledAt" TIMESTAMPTZ(3),
  "cancellationReason" TEXT,
  "completedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "Appointment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Appointment_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Appointment_leadId_fkey"
    FOREIGN KEY ("leadId") REFERENCES "Lead"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Appointment_conversationId_fkey"
    FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Appointment_contactId_fkey"
    FOREIGN KEY ("contactId") REFERENCES "Contact"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Appointment_serviceId_fkey"
    FOREIGN KEY ("serviceId") REFERENCES "Service"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Appointment_assignedUserId_fkey"
    FOREIGN KEY ("assignedUserId") REFERENCES "User"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "Appointment_valid_period"
    CHECK ("endsAt" > "startsAt")
);

CREATE INDEX "Appointment_organizationId_startsAt_idx"
ON "Appointment"("organizationId", "startsAt");

CREATE INDEX "Appointment_organizationId_status_startsAt_idx"
ON "Appointment"("organizationId", "status", "startsAt");

CREATE INDEX "Appointment_leadId_startsAt_idx"
ON "Appointment"("leadId", "startsAt");

CREATE INDEX "Appointment_conversationId_startsAt_idx"
ON "Appointment"("conversationId", "startsAt");

CREATE INDEX "Appointment_assignedUserId_startsAt_idx"
ON "Appointment"("assignedUserId", "startsAt");

export type CreateCalendarEventInput = {
  organizationId: string;
  appointmentId: string;
  title: string;
  description?: string;
  startsAt: Date;
  endsAt: Date;
  timezone: string;
  attendeeEmails?: string[];
  idempotencyKey: string;
};

export type CalendarEventResult = {
  externalEventId: string;
  meetingUrl?: string;
  meetingLocation?: string;
};

export type UpdateCalendarEventInput = Omit<
  CreateCalendarEventInput,
  'appointmentId' | 'idempotencyKey'
> & {
  appointmentId: string;
};

/**
 * Boundary for a future Google, Microsoft or other calendar adapter.
 * Appointment scheduling remains valid when no adapter is configured.
 */
export interface CalendarProvider {
  createEvent(input: CreateCalendarEventInput): Promise<CalendarEventResult>;
  updateEvent(
    externalEventId: string,
    input: UpdateCalendarEventInput,
  ): Promise<CalendarEventResult>;
  cancelEvent(externalEventId: string, reason?: string): Promise<void>;
}

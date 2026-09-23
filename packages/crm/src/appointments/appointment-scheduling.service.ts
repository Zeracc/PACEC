import { Inject, Injectable, Optional } from '@nestjs/common';
import type { CalendarProvider } from '@pacec/contracts';
import type { Repositories } from '@pacec/juridico-database';
import { LocalCalendarProvider } from '@pacec/scheduling';

type SchedulableService = {
  id: string;
  name?: string;
  meetingDurationMinutes: number;
  meetingLeadTimeHours: number;
};

type BusinessHours = Record<string, [string, string]>;

export type AppointmentSlot = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  title: string;
  description: string;
};

type BookAppointmentInput = {
  organizationId: string;
  leadId: string;
  conversationId: string;
  contactId: string;
  service: SchedulableService;
  assignedUserId?: string;
  startsAt: Date;
  source?: string;
};

const weekdayKeys = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

@Injectable()
export class AppointmentSchedulingService {
  private readonly calendar: CalendarProvider;

  constructor(
    @Optional()
    @Inject('CALENDAR_PROVIDER')
    calendar?: CalendarProvider,
  ) {
    this.calendar =
      calendar ??
      new LocalCalendarProvider({
        meetingUrl: process.env.CALENDAR_MEETING_URL?.trim() || undefined,
        meetingLocation:
          process.env.CALENDAR_MEETING_LOCATION?.trim() || undefined,
      });
  }

  async availableSlots(
    repositories: Repositories,
    organizationId: string,
    service: SchedulableService,
    now = new Date(),
    limit = 6,
  ): Promise<AppointmentSlot[]> {
    const organization =
      await repositories.organizations.findById(organizationId);
    if (!organization) return [];
    const businessHours = this.businessHours(organization.businessHours);
    if (!businessHours) return [];

    const localToday = this.localParts(now, organization.timezone);
    const rangeStart = this.localToUtc(
      { ...localToday, hour: 0, minute: 0 },
      organization.timezone,
    );
    const rangeEndDate = this.addLocalDays(localToday, 21);
    const rangeEnd = this.localToUtc(
      { ...rangeEndDate, hour: 23, minute: 59 },
      organization.timezone,
    );
    const scheduled = await repositories.appointments.listScheduledBetween(
      { organizationId },
      rangeEnd,
      rangeStart,
    );
    const minimumStart = new Date(
      now.getTime() + service.meetingLeadTimeHours * 60 * 60_000,
    );
    const slots: AppointmentSlot[] = [];

    for (
      let dayOffset = 0;
      dayOffset <= 21 && slots.length < limit;
      dayOffset += 1
    ) {
      const localDate = this.addLocalDays(localToday, dayOffset);
      const weekday =
        weekdayKeys[
          new Date(
            Date.UTC(localDate.year, localDate.month - 1, localDate.day),
          ).getUTCDay()
        ];
      const hours = businessHours[weekday];
      if (!hours) continue;
      const opening = this.minutes(hours[0]);
      const closing = this.minutes(hours[1]);
      for (
        let startMinute = opening;
        startMinute + service.meetingDurationMinutes <= closing &&
        slots.length < limit;
        startMinute += 30
      ) {
        const startsAt = this.localToUtc(
          {
            ...localDate,
            hour: Math.floor(startMinute / 60),
            minute: startMinute % 60,
          },
          organization.timezone,
        );
        if (startsAt < minimumStart) continue;
        const endsAt = new Date(
          startsAt.getTime() + service.meetingDurationMinutes * 60_000,
        );
        if (
          scheduled.some(
            (appointment) =>
              appointment.startsAt < endsAt && appointment.endsAt > startsAt,
          )
        ) {
          continue;
        }
        slots.push({
          id: `appointment:${startsAt.toISOString()}`,
          startsAt,
          endsAt,
          title: this.formatSlot(startsAt, organization.timezone),
          description: `${service.meetingDurationMinutes} min`,
        });
      }
    }
    return slots;
  }

  async book(
    repositories: Repositories,
    input: BookAppointmentInput,
    now = new Date(),
  ) {
    const scope = { organizationId: input.organizationId };
    await repositories.appointments.acquireOrganizationLock(
      input.organizationId,
    );
    const organization = await repositories.organizations.findById(
      input.organizationId,
    );
    if (!organization) return null;
    const endsAt = new Date(
      input.startsAt.getTime() + input.service.meetingDurationMinutes * 60_000,
    );
    if (
      !this.isWithinBusinessHours(
        input.startsAt,
        endsAt,
        organization.timezone,
        organization.businessHours,
      ) ||
      input.startsAt.getTime() <
        now.getTime() + input.service.meetingLeadTimeHours * 60 * 60_000 ||
      (await repositories.appointments.findConflict(
        scope,
        input.startsAt,
        endsAt,
      ))
    ) {
      return null;
    }
    const appointment = await repositories.appointments.create(scope, {
      leadId: input.leadId,
      conversationId: input.conversationId,
      contactId: input.contactId,
      serviceId: input.service.id,
      assignedUserId: input.assignedUserId,
      startsAt: input.startsAt,
      endsAt,
      timezone: organization.timezone,
      source: input.source,
    });
    const event = await this.calendar.createEvent({
      organizationId: input.organizationId,
      appointmentId: appointment.id,
      title: `Reunião comercial${input.service.name ? ` — ${input.service.name}` : ''}`,
      description: 'Reunião de decisão e alinhamento com o especialista.',
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      timezone: appointment.timezone,
      idempotencyKey: appointment.id,
    });
    return repositories.appointments.setCalendarEvent(scope, appointment.id, {
      externalCalendarEventId: event.externalEventId,
      meetingUrl: event.meetingUrl ?? null,
      meetingLocation: event.meetingLocation ?? null,
    });
  }

  async reschedule(
    repositories: Repositories,
    input: {
      organizationId: string;
      appointmentId: string;
      startsAt: Date;
      service: SchedulableService;
      externalCalendarEventId?: string | null;
    },
    now = new Date(),
  ) {
    const scope = { organizationId: input.organizationId };
    await repositories.appointments.acquireOrganizationLock(
      input.organizationId,
    );
    const organization = await repositories.organizations.findById(
      input.organizationId,
    );
    if (!organization) return null;
    const endsAt = new Date(
      input.startsAt.getTime() + input.service.meetingDurationMinutes * 60_000,
    );
    if (
      !this.isWithinBusinessHours(
        input.startsAt,
        endsAt,
        organization.timezone,
        organization.businessHours,
      ) ||
      input.startsAt.getTime() <
        now.getTime() + input.service.meetingLeadTimeHours * 60 * 60_000 ||
      (await repositories.appointments.findConflict(
        scope,
        input.startsAt,
        endsAt,
        input.appointmentId,
      ))
    ) {
      return null;
    }
    const appointment = await repositories.appointments.reschedule(
      scope,
      input.appointmentId,
      { startsAt: input.startsAt, endsAt },
    );
    const eventInput = {
      organizationId: input.organizationId,
      appointmentId: appointment.id,
      title: `Reunião comercial${input.service.name ? ` — ${input.service.name}` : ''}`,
      description: 'Reunião de decisão e alinhamento com o especialista.',
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      timezone: appointment.timezone,
    };
    const event = input.externalCalendarEventId
      ? await this.calendar.updateEvent(
          input.externalCalendarEventId,
          eventInput,
        )
      : await this.calendar.createEvent({
          ...eventInput,
          idempotencyKey: `reschedule:${appointment.id}`,
        });
    return repositories.appointments.setCalendarEvent(scope, appointment.id, {
      externalCalendarEventId: event.externalEventId,
      meetingUrl: event.meetingUrl ?? appointment.meetingUrl,
      meetingLocation: event.meetingLocation ?? appointment.meetingLocation,
    });
  }

  async cancel(
    repositories: Repositories,
    input: {
      organizationId: string;
      appointmentId: string;
      externalCalendarEventId?: string | null;
      reason?: string;
    },
  ): Promise<{ count: number }> {
    if (input.externalCalendarEventId) {
      await this.calendar.cancelEvent(
        input.externalCalendarEventId,
        input.reason,
      );
    }
    return repositories.appointments.cancel(
      { organizationId: input.organizationId },
      input.appointmentId,
      input.reason,
    );
  }

  formatSlot(startsAt: Date, timezone: string) {
    const date = new Intl.DateTimeFormat('pt-BR', {
      timeZone: timezone,
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
    }).format(startsAt);
    const time = new Intl.DateTimeFormat('pt-BR', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(startsAt);
    return `${date}, às ${time}`;
  }

  private isWithinBusinessHours(
    startsAt: Date,
    endsAt: Date,
    timezone: string,
    value: unknown,
  ) {
    const businessHours = this.businessHours(value);
    if (!businessHours) return false;
    const start = this.localParts(startsAt, timezone);
    const end = this.localParts(endsAt, timezone);
    if (
      start.year !== end.year ||
      start.month !== end.month ||
      start.day !== end.day ||
      start.second !== 0 ||
      start.minute % 30 !== 0
    ) {
      return false;
    }
    const weekday =
      weekdayKeys[
        new Date(Date.UTC(start.year, start.month - 1, start.day)).getUTCDay()
      ];
    const hours = businessHours[weekday];
    if (!hours) return false;
    const opening = this.minutes(hours[0]);
    const closing = this.minutes(hours[1]);
    const startMinute = start.hour * 60 + start.minute;
    const endMinute = end.hour * 60 + end.minute;
    return startMinute >= opening && endMinute <= closing;
  }

  private businessHours(value: unknown): BusinessHours | null {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return null;
    const entries = Object.entries(value).filter(
      (entry): entry is [string, [string, string]] =>
        Array.isArray(entry[1]) &&
        entry[1].length === 2 &&
        entry[1].every(
          (time) =>
            typeof time === 'string' &&
            /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time),
        ),
    );
    return entries.length ? Object.fromEntries(entries) : null;
  }

  private minutes(value: string) {
    const [hour, minute] = value.split(':').map(Number);
    return hour! * 60 + minute!;
  }

  private addLocalDays(
    value: { year: number; month: number; day: number },
    days: number,
  ) {
    const date = new Date(
      Date.UTC(value.year, value.month - 1, value.day + days),
    );
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
    };
  }

  private localParts(date: Date, timezone: string) {
    const values = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      })
        .formatToParts(date)
        .filter((part) => part.type !== 'literal')
        .map((part) => [part.type, Number(part.value)]),
    );
    return {
      year: values.year!,
      month: values.month!,
      day: values.day!,
      hour: values.hour!,
      minute: values.minute!,
      second: values.second!,
    };
  }

  private localToUtc(
    value: {
      year: number;
      month: number;
      day: number;
      hour: number;
      minute: number;
    },
    timezone: string,
  ) {
    const desired = Date.UTC(
      value.year,
      value.month - 1,
      value.day,
      value.hour,
      value.minute,
    );
    let guess = desired;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const actual = this.localParts(new Date(guess), timezone);
      const actualAsUtc = Date.UTC(
        actual.year,
        actual.month - 1,
        actual.day,
        actual.hour,
        actual.minute,
      );
      guess += desired - actualAsUtc;
    }
    return new Date(guess);
  }
}

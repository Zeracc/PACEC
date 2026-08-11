import type {
  CalendarEventResult,
  CalendarProvider,
  CreateCalendarEventInput,
  UpdateCalendarEventInput,
} from '@pacec/contracts';

export type BusinessHours = Record<string, [string, string]>;

export type LocalCalendarProviderOptions = {
  meetingUrl?: string;
  meetingLocation?: string;
};

/**
 * Durable scheduling remains in PostgreSQL; this adapter supplies calendar
 * metadata for demos until a Google/Microsoft adapter is configured.
 */
export class LocalCalendarProvider implements CalendarProvider {
  constructor(private readonly options: LocalCalendarProviderOptions = {}) {}

  async createEvent(
    input: CreateCalendarEventInput,
  ): Promise<CalendarEventResult> {
    return this.result(input.appointmentId);
  }

  async updateEvent(
    externalEventId: string,
    _input: UpdateCalendarEventInput,
  ): Promise<CalendarEventResult> {
    void _input;
    return {
      ...this.result(externalEventId.replace(/^local:/, '')),
      externalEventId,
    };
  }

  async cancelEvent(_externalEventId: string, _reason?: string) {
    void _externalEventId;
    void _reason;
  }

  private result(appointmentId: string): CalendarEventResult {
    return {
      externalEventId: `local:${appointmentId}`,
      meetingUrl: this.options.meetingUrl,
      meetingLocation:
        this.options.meetingLocation ?? 'A definir pelo escritório',
    };
  }
}

const weekdayKeys = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

export class BusinessCalendar {
  private readonly hours: BusinessHours | null;

  constructor(
    readonly timezone: string,
    value: unknown,
  ) {
    this.hours = this.parse(value);
  }

  isConfigured() {
    return this.hours !== null;
  }

  isOpen(at: Date) {
    if (!this.hours) return false;
    const local = this.localParts(at);
    const hours = this.hours[this.weekday(local)];
    if (!hours) return false;
    const minute = local.hour * 60 + local.minute;
    return minute >= this.minutes(hours[0]) && minute < this.minutes(hours[1]);
  }

  nextOpen(at: Date) {
    if (!this.hours || this.isOpen(at)) return at;
    const today = this.localParts(at);
    for (let offset = 0; offset <= 8; offset += 1) {
      const date = this.addDays(today, offset);
      const hours = this.hours[this.weekday(date)];
      if (!hours) continue;
      const opening = this.minutes(hours[0]);
      const candidate = this.localToUtc({
        ...date,
        hour: Math.floor(opening / 60),
        minute: opening % 60,
      });
      if (candidate > at) return candidate;
    }
    return at;
  }

  private parse(value: unknown): BusinessHours | null {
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
        ) &&
        entry[1][0] < entry[1][1],
    );
    return entries.length ? Object.fromEntries(entries) : null;
  }

  private weekday(value: { year: number; month: number; day: number }) {
    return weekdayKeys[
      new Date(Date.UTC(value.year, value.month - 1, value.day)).getUTCDay()
    ];
  }

  private minutes(value: string) {
    const [hour, minute] = value.split(':').map(Number);
    return hour! * 60 + minute!;
  }

  private addDays(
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

  private localParts(date: Date) {
    const values = Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: this.timezone,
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

  private localToUtc(value: {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
  }) {
    const desired = Date.UTC(
      value.year,
      value.month - 1,
      value.day,
      value.hour,
      value.minute,
    );
    let guess = desired;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const actual = this.localParts(new Date(guess));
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

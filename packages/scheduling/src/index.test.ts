import { describe, expect, test } from 'bun:test';

import { BusinessCalendar, LocalCalendarProvider } from './index.js';

describe('BusinessCalendar', () => {
  const hours = {
    monday: ['08:00', '18:00'],
    tuesday: ['08:00', '18:00'],
    wednesday: ['08:00', '18:00'],
    thursday: ['08:00', '18:00'],
    friday: ['08:00', '18:00'],
  };

  test('keeps work inside the configured local business window', () => {
    const calendar = new BusinessCalendar('America/Sao_Paulo', hours);
    expect(calendar.isOpen(new Date('2026-07-29T15:00:00.000Z'))).toBe(true);
    expect(calendar.isOpen(new Date('2026-07-29T23:00:00.000Z'))).toBe(false);
  });

  test('moves an after-hours job to the next business opening', () => {
    const calendar = new BusinessCalendar('America/Sao_Paulo', hours);
    expect(
      calendar.nextOpen(new Date('2026-07-31T23:00:00.000Z')).toISOString(),
    ).toBe('2026-08-03T11:00:00.000Z');
  });

  test('offers free slots respecting duration, lead time and booked meetings', () => {
    const calendar = new BusinessCalendar('America/Sao_Paulo', hours);
    // 09:00 local de uma quarta-feira; com 2 horas de antecedência o primeiro
    // horário possível é 11:00 local (14:00Z).
    const now = new Date('2026-07-29T12:00:00.000Z');
    expect(
      calendar
        .slots({
          durationMinutes: 45,
          leadTimeHours: 2,
          busy: [],
          now,
          limit: 3,
        })
        .map((slot) => slot.startsAt.toISOString()),
    ).toEqual([
      '2026-07-29T14:00:00.000Z',
      '2026-07-29T14:30:00.000Z',
      '2026-07-29T15:00:00.000Z',
    ]);
    expect(
      calendar
        .slots({
          durationMinutes: 45,
          leadTimeHours: 2,
          busy: [
            {
              startsAt: new Date('2026-07-29T14:00:00.000Z'),
              endsAt: new Date('2026-07-29T14:45:00.000Z'),
            },
          ],
          now,
          limit: 2,
        })
        .map((slot) => slot.startsAt.toISOString()),
    ).toEqual(['2026-07-29T15:00:00.000Z', '2026-07-29T15:30:00.000Z']);
  });

  test('spreads the offer across days instead of filling the first one', () => {
    const calendar = new BusinessCalendar('America/Sao_Paulo', hours);
    const now = new Date('2026-07-29T12:00:00.000Z');
    const offered = calendar.slots({
      durationMinutes: 45,
      leadTimeHours: 2,
      busy: [],
      now,
      limit: 6,
      maxPerDay: 3,
    });
    // Três por dia, do começo ao fim do expediente, cobrindo dois dias.
    expect(offered.map((slot) => slot.startsAt.toISOString())).toEqual([
      '2026-07-29T14:00:00.000Z',
      '2026-07-29T17:00:00.000Z',
      '2026-07-29T20:00:00.000Z',
      '2026-07-30T11:00:00.000Z',
      '2026-07-30T15:30:00.000Z',
      '2026-07-30T20:00:00.000Z',
    ]);
    expect(
      new Set(offered.map((slot) => slot.startsAt.toISOString().slice(0, 10)))
        .size,
    ).toBe(2);
    // maxPerDay=1 oferece o primeiro horário livre de cada dia.
    expect(
      calendar
        .slots({
          durationMinutes: 45,
          leadTimeHours: 2,
          busy: [],
          now,
          limit: 2,
          maxPerDay: 1,
        })
        .map((slot) => slot.startsAt.toISOString()),
    ).toEqual(['2026-07-29T14:00:00.000Z', '2026-07-30T11:00:00.000Z']);
  });

  test('a meeting only fits inside one business day, aligned to 30 minutes', () => {
    const calendar = new BusinessCalendar('America/Sao_Paulo', hours);
    const fits = (start: string, minutes: number) =>
      calendar.canHost(
        new Date(start),
        new Date(new Date(start).getTime() + minutes * 60_000),
      );
    expect(fits('2026-07-29T14:00:00.000Z', 45)).toBe(true);
    // Antes da abertura, desalinhado do passo de 30 minutos, depois do
    // fechamento e fim de semana.
    expect(fits('2026-07-29T10:45:00.000Z', 45)).toBe(false);
    expect(fits('2026-07-29T14:10:00.000Z', 45)).toBe(false);
    expect(fits('2026-07-29T20:45:00.000Z', 45)).toBe(false);
    expect(fits('2026-08-01T14:00:00.000Z', 45)).toBe(false);
  });

  test('without business hours there is no slot and nothing can be hosted', () => {
    const calendar = new BusinessCalendar('America/Sao_Paulo', null);
    expect(calendar.isConfigured()).toBe(false);
    expect(
      calendar.slots({ durationMinutes: 45, leadTimeHours: 2, busy: [] }),
    ).toEqual([]);
    expect(
      calendar.canHost(
        new Date('2026-07-29T14:00:00.000Z'),
        new Date('2026-07-29T14:45:00.000Z'),
      ),
    ).toBe(false);
  });
});

describe('LocalCalendarProvider', () => {
  const event = {
    organizationId: 'organization-1',
    appointmentId: 'appointment-1',
    title: 'Reunião comercial',
    startsAt: new Date('2026-08-10T15:00:00.000Z'),
    endsAt: new Date('2026-08-10T16:00:00.000Z'),
    timezone: 'America/Sao_Paulo',
    idempotencyKey: 'appointment-1',
  };

  test('creates, updates and cancels a deterministic local event', async () => {
    const provider = new LocalCalendarProvider({
      meetingUrl: 'https://meet.example.test/pacec',
      meetingLocation: 'Sala virtual',
    });
    const created = await provider.createEvent(event);
    expect(created).toEqual({
      externalEventId: 'local:appointment-1',
      meetingUrl: 'https://meet.example.test/pacec',
      meetingLocation: 'Sala virtual',
    });
    expect(
      await provider.updateEvent(created.externalEventId, {
        ...event,
        startsAt: new Date('2026-08-10T16:00:00.000Z'),
      }),
    ).toEqual(created);
    await expect(
      provider.cancelEvent(created.externalEventId, 'Teste'),
    ).resolves.toBeUndefined();
  });
});

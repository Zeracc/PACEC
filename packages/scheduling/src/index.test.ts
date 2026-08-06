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

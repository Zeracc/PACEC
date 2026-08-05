import { describe, expect, test } from 'bun:test';

import { BusinessCalendar } from './index.js';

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

import { expect, test } from 'bun:test';

import { officeNowForInput, officeTimeToUtc } from './reschedule.js';

test('remarcar: a hora digitada é lida no fuso do escritório', () => {
  // São Paulo está em UTC-3 o ano todo desde 2019.
  expect(
    officeTimeToUtc('2026-09-28T08:00', 'America/Sao_Paulo')?.toISOString(),
  ).toBe('2026-09-28T11:00:00.000Z');
  // O mesmo texto em outro fuso é outro instante: é isso que o campo antigo
  // ignorava ao usar o relógio de quem digita.
  expect(
    officeTimeToUtc('2026-09-28T08:00', 'America/Manaus')?.toISOString(),
  ).toBe('2026-09-28T12:00:00.000Z');
  // Fuso com meia hora de diferença também fecha.
  expect(
    officeTimeToUtc('2026-09-28T08:00', 'Asia/Kolkata')?.toISOString(),
  ).toBe('2026-09-28T02:30:00.000Z');
});

test('remarcar: texto que não é data e hora não vira agendamento', () => {
  for (const value of ['', 'amanhã cedo', '28/09/2026 08:00', '2026-09-28'])
    expect(officeTimeToUtc(value, 'America/Sao_Paulo')).toBeNull();
});

test('remarcar: o mínimo do campo é o agora do escritório', () => {
  const now = new Date('2026-09-23T23:30:00.000Z');
  expect(officeNowForInput(now, 'America/Sao_Paulo')).toBe('2026-09-23T20:30');
  expect(officeNowForInput(now, 'UTC')).toBe('2026-09-23T23:30');
});

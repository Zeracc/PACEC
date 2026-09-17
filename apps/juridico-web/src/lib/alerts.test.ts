import { expect, test } from 'bun:test';

import { alertBadge, unreadAlerts } from './alerts';

test('conta só os alertas ainda não lidos', () => {
  expect(
    unreadAlerts([
      { readAt: null },
      { readAt: '2026-09-17T10:00:00.000Z' },
      { readAt: null },
    ]),
  ).toBe(2);
  expect(unreadAlerts([])).toBe(0);
});

test('sem alerta não lido não há indicador', () => {
  expect(alertBadge(0)).toBeNull();
});

test('indicador com a quantidade e o texto para leitor de tela', () => {
  expect(alertBadge(1)).toEqual({
    text: '1',
    label: 'Alertas, 1 não lido',
  });
  expect(alertBadge(3)).toEqual({
    text: '3',
    label: 'Alertas, 3 não lidos',
  });
});

test('acima de 9 o indicador não cresce', () => {
  expect(alertBadge(10)).toEqual({
    text: '9+',
    label: 'Alertas, 10 não lidos',
  });
  // A lista da API traz os 50 mais recentes: com todos não lidos, pode haver
  // mais.
  expect(alertBadge(50)).toEqual({
    text: '9+',
    label: 'Alertas, 50 ou mais não lidos',
  });
});

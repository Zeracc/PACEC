import { expect, test } from 'bun:test';

import {
  REFRESH_AGUARDANDO_MS,
  REFRESH_PADRAO_MS,
  refreshIntervalMs,
} from './conversation-refresh';

test('conversa sem mensagem na fila usa o ciclo padrão', () => {
  expect(refreshIntervalMs(undefined)).toBe(REFRESH_PADRAO_MS);
  expect(refreshIntervalMs([])).toBe(REFRESH_PADRAO_MS);
  expect(refreshIntervalMs([{ status: 'SENT' }, { status: 'DELIVERED' }])).toBe(
    REFRESH_PADRAO_MS,
  );
});

// Enquanto a resposta recém-enviada está "Na fila", a tela precisa acompanhar
// o worker de perto: era esse intervalo que fazia o painel parecer parado.
test('mensagem na fila acelera a atualização', () => {
  expect(
    refreshIntervalMs([{ status: 'DELIVERED' }, { status: 'QUEUED' }]),
  ).toBe(REFRESH_AGUARDANDO_MS);
  expect(REFRESH_AGUARDANDO_MS).toBeLessThan(REFRESH_PADRAO_MS);
});

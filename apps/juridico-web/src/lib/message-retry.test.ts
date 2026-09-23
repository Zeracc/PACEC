import { expect, test } from 'bun:test';

import { podeReenviarMensagem } from './message-retry';

const pessoa = { id: 'u1', name: 'Atendente' };

test('resposta digitada por pessoa que falhou pode ser reenviada', () => {
  expect(
    podeReenviarMensagem({
      direction: 'OUTBOUND',
      status: 'FAILED',
      createdByUser: pessoa,
    }),
  ).toBe(true);
});

test('resposta automática que falhou não oferece reenvio', () => {
  // A fila só aceita PANEL_REPLY: aqui o botão devolveria
  // "Failed message is not available for retry." (achado 3 da homologação).
  for (const createdByUser of [null, undefined])
    expect(
      podeReenviarMensagem({
        direction: 'OUTBOUND',
        status: 'FAILED',
        createdByUser,
      }),
    ).toBe(false);
});

test('mensagem que não falhou e recebida nunca oferecem reenvio', () => {
  expect(
    podeReenviarMensagem({
      direction: 'OUTBOUND',
      status: 'DELIVERED',
      createdByUser: pessoa,
    }),
  ).toBe(false);
  expect(
    podeReenviarMensagem({
      direction: 'INBOUND',
      status: 'FAILED',
      createdByUser: pessoa,
    }),
  ).toBe(false);
});

import { expect, test } from 'bun:test';

import { deliveryKindLabels, deliveryRetry } from './deliveries';

test('reenvio: só estados parados, e envio incerto exige confirmação', () => {
  expect(deliveryRetry('FAILED')).toEqual({ allowed: true, confirm: false });
  expect(deliveryRetry('BLOCKED').allowed).toBe(true);
  expect(deliveryRetry('BLOCKED').confirm).toBe(false);
  expect(deliveryRetry('BLOCKED').warning).toContain('template aprovado');
  const uncertain = deliveryRetry('UNKNOWN');
  expect(uncertain).toMatchObject({ allowed: true, confirm: true });
  expect(uncertain.warning).toContain('pode já ter recebido');
  for (const status of [
    'PENDING',
    'SENDING',
    'ACCEPTED',
    'SENT',
    'DELIVERED',
    'READ',
    'CANCELED',
  ])
    expect(deliveryRetry(status).allowed).toBe(false);
});

test('rótulo por tipo de entrega', () => {
  expect(deliveryKindLabels.CASE_UPDATE_NOTICE).toBe('Aviso de intimação');
  expect(deliveryKindLabels.REPLY).toBe('Resposta ao cliente');
});

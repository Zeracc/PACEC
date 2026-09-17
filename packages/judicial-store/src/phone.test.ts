import { expect, test } from 'bun:test';

import { contactPhoneVariants } from './phone.js';

test('telefone: celular brasileiro é a mesma linha com ou sem o nono dígito', () => {
  expect(contactPhoneVariants('+5531999995576')).toEqual([
    '+5531999995576',
    '+553199995576',
  ]);
  expect(contactPhoneVariants('+553199995576')).toEqual([
    '+553199995576',
    '+5531999995576',
  ]);
});

test('telefone: fixo e número de outro país não ganham variante', () => {
  // Fixo (começa em 2..5) nunca recebeu o nono dígito.
  expect(contactPhoneVariants('+553133334444')).toEqual(['+553133334444']);
  expect(contactPhoneVariants('+13125550123')).toEqual(['+13125550123']);
  expect(contactPhoneVariants('+55319')).toEqual(['+55319']);
});

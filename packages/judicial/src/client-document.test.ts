import { expect, test } from 'bun:test';

import { normalizeClientDocument } from './index.js';

test('CPF é guardado só com dígitos e exige dígitos verificadores válidos', () => {
  expect(normalizeClientDocument('CPF', '529.982.247-25')).toBe('52998224725');
  expect(normalizeClientDocument('CPF', '52998224725')).toBe('52998224725');
  expect(normalizeClientDocument('CPF', '529.982.247-24')).toBeNull();
  expect(normalizeClientDocument('CPF', '111.111.111-11')).toBeNull();
  expect(normalizeClientDocument('CPF', '1234')).toBeNull();
});

test('RG é guardado sem pontuação, em maiúsculas, e precisa de ao menos um dígito', () => {
  expect(normalizeClientDocument('RG', 'mg-12.345.678')).toBe('MG12345678');
  expect(normalizeClientDocument('RG', '12.345.678-x')).toBe('12345678X');
  expect(normalizeClientDocument('RG', 'ABCDE')).toBeNull();
  expect(normalizeClientDocument('RG', '12')).toBeNull();
  expect(normalizeClientDocument('RG', '1'.repeat(15))).toBeNull();
});

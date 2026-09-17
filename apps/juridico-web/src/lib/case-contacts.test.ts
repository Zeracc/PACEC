import { expect, test } from 'bun:test';

import {
  type CaseGrant,
  type CaseQuery,
  formatClientDocument,
  hasWhatsApp,
  visibleQueries,
} from './case-contacts';

const grant = (overrides: Partial<CaseGrant>): CaseGrant => ({
  id: 'g',
  name: 'Cliente',
  verified_phone: null,
  client_document_type: null,
  client_document: null,
  ...overrides,
});
const query = (id: string, status: string, minute: number): CaseQuery => ({
  id,
  status,
  created_at: `2026-09-16T10:${String(minute).padStart(2, '0')}:00.000Z`,
  error_code: status === 'FAILED' ? 'COLLECTION_FAILED' : null,
});

test('cliente sem WhatsApp aparece pelo documento e não recebe envio', () => {
  const withoutPhone = grant({
    client_document_type: 'CPF',
    client_document: '52998224725',
  });
  expect(hasWhatsApp(withoutPhone)).toBe(false);
  expect(formatClientDocument(withoutPhone)).toBe('CPF 529.982.247-25');
  expect(
    formatClientDocument(
      grant({ client_document_type: 'RG', client_document: 'MG12345678' }),
    ),
  ).toBe('RG MG12345678');
  const withPhone = grant({ verified_phone: '+5531999990000' });
  expect(hasWhatsApp(withPhone)).toBe(true);
  expect(formatClientDocument(withPhone)).toBeNull();
});

test('consultas: concluídas e canceladas somem; falha fica até ser superada', () => {
  expect(
    visibleQueries([
      query('old-done', 'COMPLETED', 1),
      query('canceled', 'CANCELED', 2),
    ]),
  ).toEqual([]);
  // Falha mais recente fica para "Tentar novamente"; a antiga não.
  expect(
    visibleQueries([
      query('old-fail', 'FAILED', 1),
      query('done', 'COMPLETED', 2),
      query('new-fail', 'FAILED', 3),
    ]).map((q) => q.id),
  ).toEqual(['new-fail']);
  // Concluída depois da falha: nada a fazer.
  expect(
    visibleQueries([query('fail', 'FAILED', 1), query('done', 'COMPLETED', 2)]),
  ).toEqual([]);
  // Em andamento aparece, junto da falha que ainda vale.
  expect(
    visibleQueries([
      query('fail', 'FAILED', 1),
      query('running', 'PROCESSING', 2),
    ]).map((q) => q.id),
  ).toEqual(['running', 'fail']);
});

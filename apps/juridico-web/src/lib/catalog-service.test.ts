import { expect, test } from 'bun:test';

import {
  describeCatalogService,
  serviceNameLimit,
  validateCatalogService,
} from './catalog-service';

const valid = {
  name: 'Consultoria jurídica',
  description: 'Primeira conversa com o advogado',
  meetingDurationMinutes: 45,
  meetingLeadTimeHours: 2,
};

test('catálogo: nome maior que o limite do menu do WhatsApp é recusado', () => {
  expect(validateCatalogService(valid)).toBeNull();
  expect(valid.name.length).toBeLessThanOrEqual(serviceNameLimit);
  expect(
    validateCatalogService({
      ...valid,
      name: 'a'.repeat(serviceNameLimit + 1),
    }),
  ).toContain('menu do WhatsApp');
  expect(validateCatalogService({ ...valid, name: ' a ' })).toContain(
    'Informe o nome',
  );
  expect(
    validateCatalogService({ ...valid, description: 'd'.repeat(73) }),
  ).toContain('descrição');
});

test('catálogo: duração e antecedência ficam dentro do que a agenda aceita', () => {
  expect(
    validateCatalogService({ ...valid, meetingDurationMinutes: 10 }),
  ).toContain('duração');
  expect(
    validateCatalogService({ ...valid, meetingDurationMinutes: 45.5 }),
  ).toContain('duração');
  expect(
    validateCatalogService({ ...valid, meetingLeadTimeHours: -1 }),
  ).toContain('antecedência');
  expect(
    validateCatalogService({ ...valid, meetingLeadTimeHours: 0 }),
  ).toBeNull();
});

test('catálogo: resumo mostra descrição, duração e antecedência', () => {
  const summary = describeCatalogService({
    id: 'synthetic',
    name: 'Consultoria jurídica',
    description: 'Primeira conversa',
    isActive: true,
    meetingDurationMinutes: 45,
    meetingLeadTimeHours: 0,
  });
  expect(summary).toBe('Primeira conversa · 45 min · sem antecedência mínima');
});

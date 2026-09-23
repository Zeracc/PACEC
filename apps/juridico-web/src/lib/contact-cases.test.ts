import { expect, test } from 'bun:test';

import { casesByContact, type ContactCase } from './contact-cases.js';

const row = (contactId: string, caseId: string): ContactCase => ({
  contactId,
  caseId,
  processNumber: `0000000-00.2026.8.13.00${caseId}`,
  title: `Processo ${caseId}`,
});

test('clientes: agrupa os processos por contato sem repetir o mesmo', () => {
  const grouped = casesByContact([
    row('c1', '01'),
    row('c1', '02'),
    // Dois vínculos para o mesmo processo (número antigo e novo do cliente)
    // não viram dois processos na tela.
    row('c1', '01'),
    row('c2', '03'),
  ]);
  expect(grouped.get('c1')?.map((item) => item.caseId)).toEqual(['01', '02']);
  expect(grouped.get('c2')).toHaveLength(1);
  // Contato sem vínculo continua sem processo: é ele que ainda precisa de
  // cadastro.
  expect(grouped.get('c3')).toBeUndefined();
});

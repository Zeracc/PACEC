import { expect, test } from 'bun:test';

import {
  CASE_UPDATE_NOTICE_MENU,
  classifyJudicialPublication,
  formatCaseUpdateDraft,
  formatCaseUpdateHeadline,
  formatCaseUpdateNotice,
  parseJudicialCommand,
} from './index.js';

test('classificação usa o tipo informado pelo tribunal, sem ler o inteiro teor', () => {
  expect(
    classifyJudicialPublication({
      communicationType: 'Intimação',
      documentType: 'Despacho',
      medium: 'diario',
    }),
  ).toEqual({ kind: 'INTIMACAO', movement: 'Publicação de intimação' });
  expect(
    classifyJudicialPublication({
      communicationType: 'CITACAO',
      documentType: null,
      medium: 'diario',
    }).kind,
  ).toBe('CITACAO');
  // Edital prevalece: o meio de publicação decide, não só o rótulo.
  expect(
    classifyJudicialPublication({
      communicationType: 'Intimação',
      documentType: null,
      medium: 'edital',
    }).kind,
  ).toBe('EDITAL');
  expect(
    classifyJudicialPublication({
      communicationType: 'Lista de distribuição',
      documentType: null,
      medium: 'desconhecido',
    }),
  ).toEqual({
    kind: 'COMUNICACAO',
    movement: 'Publicação no Diário de Justiça Eletrônico',
  });
});

test('título do alerta cita o cliente; sem cliente, cita o número', () => {
  expect(
    formatCaseUpdateHeadline({
      kind: 'INTIMACAO',
      clientNames: 'Cliente Sintética',
      processNumber: '5000000-00.2026.8.13.0001',
    }),
  ).toBe('Nova intimação relacionada ao processo de Cliente Sintética.');
  expect(
    formatCaseUpdateHeadline({
      kind: 'EDITAL',
      clientNames: null,
      processNumber: '5000000-00.2026.8.13.0001',
    }),
  ).toBe('Novo edital relacionado ao processo 5000000-00.2026.8.13.0001.');
});

test('rascunho ao cliente só usa cabeçalho da publicação e não promete prazo', () => {
  const draft = formatCaseUpdateDraft({
    communicationType: 'Intimação',
    documentType: null,
    medium: 'diario',
    processNumber: '5000000-00.2026.8.13.0001',
    availableOn: '2026-09-15',
    tribunal: 'TJMG',
    courtUnit: 'Vara sintética',
  });
  expect(draft).toBe(
    'Houve uma publicação de intimação no seu processo 5000000-00.2026.8.13.0001, disponibilizada em 15/09/2026 (TJMG — Vara sintética). O escritório está analisando e vai orientar você sobre os próximos passos.',
  );
  expect(draft.toLowerCase()).not.toContain('prazo');
});

test('aviso é uma linha só (variável de template) e não revela o conteúdo', () => {
  const notice = formatCaseUpdateNotice('5000000-00.2026.8.13.0001');
  expect(notice).not.toMatch(/[\n\t]| {5}/);
  expect(notice).toContain('Responda VER');
  expect(notice).toContain('SAIR');
  expect(CASE_UPDATE_NOTICE_MENU.options.map((o) => o.id)).toEqual([
    'judicial:update',
  ]);
});

test('VER, o botão e o número da opção pedem o resumo; SAIR continua prevalecendo', () => {
  for (const text of ['ver', 'VER ATUALIZAÇÃO', 'ver atualizacao'])
    expect(parseJudicialCommand(text)).toEqual({ kind: 'update' });
  expect(parseJudicialCommand('Ver atualização', 'judicial:update')).toEqual({
    kind: 'update',
  });
  expect(parseJudicialCommand('1', undefined, ['judicial:update'])).toEqual({
    kind: 'update',
  });
  expect(parseJudicialCommand('SAIR', 'judicial:update')).toEqual({
    kind: 'stop',
  });
  expect(parseJudicialCommand('verificar')).toEqual({ kind: 'help' });
});

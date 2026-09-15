import { expect, test } from 'bun:test';

import {
  compareSnapshots,
  formatJudicialSummary,
  type JudicialSnapshot,
  parseJudicialCommand,
} from './index.js';

test('commands do not accept CPF or arbitrary numbers as a query identity', () => {
  expect(parseJudicialCommand('consultar')).toEqual({
    kind: 'query',
    number: undefined,
  });
  expect(parseJudicialCommand('CONSULTAR 12345678900')).toEqual({
    kind: 'help',
  });
  expect(parseJudicialCommand('parar')).toEqual({ kind: 'stop' });
});

test('menu: button ids, typed titles and numbers map to the menu actions', () => {
  expect(parseJudicialCommand('Olá')).toEqual({ kind: 'help' });
  expect(parseJudicialCommand('Consultar processo', 'judicial:query')).toEqual({
    kind: 'query',
    number: undefined,
  });
  expect(parseJudicialCommand('Falar com a equipe', 'judicial:team')).toEqual({
    kind: 'team',
  });
  expect(parseJudicialCommand('1')).toEqual({
    kind: 'query',
    number: undefined,
  });
  expect(parseJudicialCommand(' falar com a equipe ')).toEqual({
    kind: 'team',
  });
  expect(parseJudicialCommand('SAIR', 'judicial:team')).toEqual({
    kind: 'stop',
  });
});

test('summary identifies changed and missing records without interpreting legal consequences', () => {
  const previous: JudicialSnapshot = {
    organizationId: 'o',
    caseId: 'c',
    processNumber: 'synthetic',
    tribunal: 'TJMG_1G',
    collectedAt: '2026-09-10',
    complete: true,
    movements: [],
    documents: [{ id: 'gone', title: 'Old', text: 'old' }],
  };
  const current: JudicialSnapshot = {
    ...previous,
    movements: [
      {
        occurredAt: '2026-09-10',
        description: 'Sentença',
        documentReference: null,
      },
    ],
    documents: [],
  };
  const summary = formatJudicialSummary(
    current,
    compareSnapshots(current, previous),
  );
  expect(summary).toContain('mudanças');
  expect(summary).toContain('Sentença');
  expect(summary).toContain('ausentes');
  expect(summary).not.toContain('Sem novidades');
  expect(() =>
    formatJudicialSummary(
      { ...current, complete: false },
      compareSnapshots(current, previous),
    ),
  ).toThrow('INCOMPLETE');
});

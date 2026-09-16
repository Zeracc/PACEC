import { expect, test } from 'bun:test';

import {
  compareSnapshots,
  formatJudicialSummary,
  JUDICIAL_SERVICE_DESCRIPTION_LIMIT,
  JUDICIAL_SERVICE_NAME_LIMIT,
  judicialMenu,
  judicialServiceMenu,
  judicialSlotMenu,
  type JudicialSnapshot,
  parseJudicialCommand,
  shortenServiceTitle,
} from './index.js';

const service = '3f1d0f1a-6f4a-4f3e-9c2b-8a1d5e7c9b01';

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

test('menu: agendamento só entra no menu quando o escritório tem catálogo', () => {
  expect(judicialMenu({ scheduling: false }).options.map((o) => o.id)).toEqual([
    'judicial:query',
    'judicial:team',
  ]);
  const menu = judicialMenu({ scheduling: true });
  expect(menu.options.map((option) => option.id)).toEqual([
    'judicial:query',
    'judicial:schedule',
    'judicial:team',
  ]);
  // A Meta aceita no máximo três botões, de 20 caracteres.
  expect(menu.options).toHaveLength(3);
  expect(menu.options.every((option) => option.title.length <= 20)).toBe(true);
  expect(menu.presentation).toBe('button');
  expect(
    parseJudicialCommand('Agendar consultoria', 'judicial:schedule'),
  ).toEqual({ kind: 'schedule' });
  expect(parseJudicialCommand('agendar')).toEqual({ kind: 'schedule' });
});

test('menu: número digitado vale para as opções que o cliente recebeu', () => {
  const other = '9c2b8a1d-5e7c-4b01-9f3e-6f4a3f1d0f1a';
  const offered = [`judicial:service:${service}`, `judicial:service:${other}`];
  expect(parseJudicialCommand('2', undefined, offered)).toEqual({
    kind: 'service',
    serviceId: other,
  });
  // Sem menu anterior, o número volta ao comportamento do menu principal.
  expect(parseJudicialCommand('2')).toEqual({ kind: 'team' });
  // Uma opção que não existe mais não vira serviço nem trava o atendimento.
  expect(parseJudicialCommand('3', undefined, offered)).toEqual({
    kind: 'help',
  });
  expect(parseJudicialCommand('SAIR', undefined, offered)).toEqual({
    kind: 'stop',
  });
});

test('catálogo: nome longo é cortado na palavra inteira, não no meio dela', () => {
  expect(shortenServiceTitle('Revisão de benefício previdenciário')).toBe(
    'Revisão de benefício…',
  );
  expect(shortenServiceTitle('  Consultoria jurídica  ')).toBe(
    'Consultoria jurídica',
  );
  // Palavra única sem espaço: corta e marca, sem passar do limite.
  const unica = shortenServiceTitle('Inventarioepartilhaextrajudicialcompleto');
  expect(unica.endsWith('…')).toBe(true);
  expect(unica.length).toBeLessThanOrEqual(JUDICIAL_SERVICE_NAME_LIMIT);
  // A pontuação não fica pendurada antes das reticências.
  expect(shortenServiceTitle('Divórcio consensual, litigioso e revisão')).toBe(
    'Divórcio consensual…',
  );
});

test('catálogo: nomes e descrições são cortados nos limites da Meta', () => {
  const menu = judicialServiceMenu(
    Array.from({ length: 12 }, (_, index) => ({
      id: `3f1d0f1a-6f4a-4f3e-9c2b-8a1d5e7c9b${String(index).padStart(2, '0')}`,
      name: 'Consultoria jurídica completa e detalhada',
      description: 'd'.repeat(120),
      meetingDurationMinutes: 45,
    })),
  );
  expect(menu.options).toHaveLength(10);
  expect(menu.presentation).toBe('list');
  expect(
    menu.options.every(
      (option) =>
        option.title.length <= JUDICIAL_SERVICE_NAME_LIMIT &&
        (option.description?.length ?? 0) <= JUDICIAL_SERVICE_DESCRIPTION_LIMIT,
    ),
  ).toBe(true);
  expect(parseJudicialCommand('', menu.options[0]!.id)).toEqual({
    kind: 'service',
    serviceId: '3f1d0f1a-6f4a-4f3e-9c2b-8a1d5e7c9b00',
  });
});

test('horários: a opção carrega serviço e início, e volta igual no parser', () => {
  const startsAt = new Date('2026-09-16T17:00:00.000Z');
  const menu = judicialSlotMenu(
    [{ serviceId: service, startsAt, durationMinutes: 45 }],
    'America/Sao_Paulo',
  );
  const [option] = menu.options;
  expect(option!.title.length).toBeLessThanOrEqual(24);
  expect(option!.description).toBe('45 min');
  expect(parseJudicialCommand('', option!.id)).toEqual({
    kind: 'slot',
    serviceId: service,
    startsAt,
  });
  // Id inválido não vira agendamento.
  expect(parseJudicialCommand('', 'judicial:slot:nao-uuid:1789430400')).toEqual(
    {
      kind: 'help',
    },
  );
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

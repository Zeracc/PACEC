import { expect, test } from 'bun:test';

import {
  canNotify,
  type CaseIntimation,
  intimationDecision,
  intimationQueryStatus,
  intimationStage,
} from './case-intimations';

const item = (overrides: Partial<CaseIntimation>): CaseIntimation => ({
  djen_id: '1',
  communication_id: 'communication',
  tribunal: 'TJMG',
  court_unit: 'Vara sintética',
  process_number: '5000000-00.2026.8.13.0001',
  communication_type: 'Intimação',
  medium: 'diario',
  available_on: '2026-09-15',
  content: 'Texto sintético',
  link: null,
  active: true,
  matched: true,
  pending: true,
  lawyer_names: 'Advogada Sintética',
  acknowledged_at: null,
  acknowledged_by_name: null,
  query_status: 'PENDING',
  query_error_code: null,
  query_baseline: null,
  added_movements: null,
  notice_id: null,
  notice_status: null,
  notice_failure_code: null,
  notice_created_at: null,
  notice_contact_name: null,
  notice_approved_by_name: null,
  notice_summary: null,
  summary_released_at: null,
  summary_status: null,
  headline: 'Nova intimação relacionada ao processo de Cliente Sintética.',
  movement: 'Publicação de intimação',
  action: 'Revisar e decidir se deseja comunicar o cliente.',
  draft: 'Rascunho',
  ...overrides,
});

test('consulta ao tribunal: falha nunca vira "sem novidades"', () => {
  const failed = intimationQueryStatus(item({ query_status: 'FAILED' }));
  expect(failed.tone).toBe('danger');
  expect(failed.detail).toContain('não significa ausência de novidades');
  expect(intimationQueryStatus(item({ query_status: null })).detail).toContain(
    'contato autorizado',
  );
  expect(
    intimationQueryStatus(
      item({
        query_status: 'COMPLETED',
        query_baseline: false,
        added_movements: [
          { occurredAt: '2026-09-15', description: 'Intimação expedida' },
        ],
      }),
    ).label,
  ).toBe('Consulta concluída — 1 movimentação nova');
  // Primeira coleta não tem com o que comparar: não diz "sem movimentação".
  expect(
    intimationQueryStatus(
      item({ query_status: 'COMPLETED', query_baseline: true }),
    ).label,
  ).toContain('primeira coleta');
});

test('decisão: aviso, resumo pedido pelo cliente e "não comunicar"', () => {
  expect(intimationDecision(item({}))).toBeNull();
  expect(
    intimationDecision(item({ pending: false, notice_status: 'ACCEPTED' }))
      ?.label,
  ).toBe('Aviso ao cliente enviado — aguardando o cliente responder VER');
  expect(
    intimationDecision(
      item({
        pending: false,
        notice_status: 'READ',
        summary_released_at: '2026-09-16T10:00:00Z',
        summary_status: 'DELIVERED',
      }),
    )?.label,
  ).toBe('Cliente pediu o resumo; resumo entregue');
  expect(
    intimationDecision(
      item({ pending: false, acknowledged_by_name: 'Advogada Sintética' }),
    )?.label,
  ).toBe('Sem comunicação ao cliente — ciência de Advogada Sintética');
});

test('novo aviso só depois de falha, bloqueio ou cancelamento; incerto não repete', () => {
  expect(canNotify(item({}))).toBe(true);
  expect(canNotify(item({ notice_status: 'BLOCKED' }))).toBe(true);
  expect(canNotify(item({ notice_status: 'UNKNOWN' }))).toBe(false);
  expect(canNotify(item({ notice_status: 'PENDING' }))).toBe(false);
});

test('situação no topo do cartão: decisão pendente, aviso e não comunicar', () => {
  expect(intimationStage(item({}))).toEqual({
    label: 'Aguardando sua decisão',
    tone: 'warning',
  });
  expect(intimationStage(item({ pending: false })).label).toBe(
    'Não comunicada ao cliente',
  );
  expect(
    intimationStage(item({ pending: false, notice_status: 'DELIVERED' })),
  ).toEqual({ label: 'Cliente avisado', tone: 'success' });
  expect(
    intimationStage(item({ pending: false, notice_status: 'PENDING' })).tone,
  ).toBe('info');
  expect(
    intimationStage(item({ pending: false, notice_status: 'UNKNOWN' })).tone,
  ).toBe('warning');
  for (const status of ['FAILED', 'BLOCKED', 'CANCELED'])
    expect(
      intimationStage(item({ pending: false, notice_status: status })),
    ).toEqual({ label: 'Aviso não entregue', tone: 'danger' });
});

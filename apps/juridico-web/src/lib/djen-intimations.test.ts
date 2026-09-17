import { expect, test } from 'bun:test';

import {
  communicationTags,
  communicationText,
  communicationViews,
  defaultSelection,
  type DjenCandidate,
  type DjenCommunication,
  type DjenLawyer,
  hasPriorCommunications,
  sweepStatus,
} from './djen-intimations';

const lawyer = (overrides: Partial<DjenLawyer>): DjenLawyer => ({
  id: 'lawyer',
  name: 'Advogada Sintética',
  email: 'synthetic@example.test',
  role: 'AGENT',
  oabs: [
    {
      id: 'oab',
      number: '123456',
      suffix: '',
      uf: 'MG',
      confirmedAt: '2026-09-16T10:00:00Z',
      baselineAt: null,
    },
  ],
  next_run_at: null,
  last_started_at: null,
  last_success_at: null,
  covered_until: null,
  last_error_code: null,
  failures: 0,
  stale_tribunals: null,
  pending: 0,
  ...overrides,
});

test('djen tela: texto do tribunal vira texto, nunca HTML', () => {
  expect(
    communicationText(
      'Agravante - A.B.;<br />Relator - Des. X<script>alert(1)</script>&nbsp;&amp; outros',
    ),
  ).toBe('Agravante - A.B.;\nRelator - Des. Xalert(1) & outros');
});

test('djen tela: descoberta só pré-marca o número informado', () => {
  const candidates: DjenCandidate[] = [
    {
      oab: { numero: '123456', sufixo: '', uf: 'MG' },
      nomes: ['A'],
      comunicacoes: 10,
      tribunais: ['TJMG'],
      confianca: 'exata',
    },
    {
      oab: { numero: '123456', sufixo: 'N', uf: 'MG' },
      nomes: ['A'],
      comunicacoes: 3,
      tribunais: ['SEEU'],
      confianca: 'provavel',
    },
    {
      oab: { numero: '123456', sufixo: 'A', uf: 'MG' },
      nomes: ['B'],
      comunicacoes: 1,
      tribunais: ['TJMG'],
      confianca: 'verificar',
    },
  ];
  expect([...defaultSelection(candidates)]).toEqual(['123456/MG']);
});

test('djen tela: situação da consulta distingue sem OAB, aguardando, falha e sucesso', () => {
  expect(sweepStatus(lawyer({ oabs: [] })).tone).toBe('neutral');
  expect(sweepStatus(lawyer({})).label).toBe('Aguardando primeira consulta');
  expect(
    sweepStatus(
      lawyer({
        last_success_at: '2026-09-16T10:00:00Z',
        last_error_code: 'DJEN_INDISPONIVEL',
      }),
    ),
  ).toEqual({
    label: 'Falha na última consulta: DJEN indisponível',
    tone: 'danger',
  });
  expect(
    sweepStatus(lawyer({ last_success_at: '2026-09-16T10:00:00Z' })).tone,
  ).toBe('success');
});

test('djen tela: referência inicial nunca aparece como nova', () => {
  const base: DjenCommunication = {
    id: 'c',
    user_id: 'lawyer',
    lawyer_name: 'Advogada Sintética',
    djen_id: 1,
    tribunal: 'TJMG',
    court_unit: 'Vara',
    process_number: '0000001-00.2026.8.13.0001',
    communication_type: 'Intimação',
    document_type: null,
    medium: 'diario',
    available_on: '2026-09-16',
    content: '',
    link: null,
    active: true,
    cancellation: null,
    matched_oab: '123456/MG',
    baseline: true,
    first_seen_at: '2026-09-16T10:00:00Z',
    acknowledged_at: null,
    acknowledged_by_name: null,
    case_id: null,
    case_title: null,
    client_names: null,
  };
  expect(communicationTags(base).map((t) => t.label)).toEqual([
    'Anterior ao vínculo da OAB',
  ]);
  expect(
    communicationTags({ ...base, baseline: false, matched_oab: null }).map(
      (t) => t.label,
    ),
  ).toEqual(['Nova', 'OAB fora da lista de advogados']);
});

test('djen tela: visões com rótulo claro e total de novas por advogado', () => {
  const vanessa = lawyer({ id: 'v', pending: 2 });
  const outro = lawyer({ id: 'o', pending: 3, oabs: [] });
  expect(communicationViews([vanessa, outro], '').map((v) => v.label)).toEqual([
    'Aguardando ciência (5)',
    'Todas as comunicações',
  ]);
  expect(communicationViews([vanessa, outro], 'v')[0]?.label).toBe(
    'Aguardando ciência (2)',
  );
  // Sem primeira consulta feita, não há o que apontar em Todas.
  expect(hasPriorCommunications([vanessa], 'v')).toBe(false);
  const consultada = lawyer({
    id: 'v',
    oabs: [{ ...vanessa.oabs[0]!, baselineAt: '2026-09-16T14:27:54Z' }],
  });
  expect(hasPriorCommunications([consultada, outro], '')).toBe(true);
  expect(hasPriorCommunications([consultada, outro], 'o')).toBe(false);
});

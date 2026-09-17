import type {
  Comunicacao,
  ConsultaPorOab,
  ResultadoConsulta,
} from '@pacec/djen-collector';
import { DjenError } from '@pacec/djen-collector';
import type {
  DjenSweepJob,
  DjenSweepOutcome,
  JudicialDjenStore,
} from '@pacec/judicial-store/djen';
import { expect, test } from 'bun:test';

import {
  addDays,
  brazilDate,
  DJEN_BASELINE_DAYS,
  DjenSweepProcessor,
  loadDjenWorkerEnvironment,
  sweepPeriods,
} from './djen-processor.js';

const identity = (id: string, suffix: string, baselineAt: string | null) => ({
  id,
  number: '123456',
  suffix,
  uf: 'MG',
  baselineAt,
});

const communication = (id: number, suffix: string): Comunicacao => ({
  id,
  hash: `hash-${id}`,
  tribunal: 'TJMG',
  orgao: 'Vara sintética',
  numeroProcesso: `0000${id}-00.2026.8.13.0001`,
  numeroProcessoSemMascara: `0000${id}0020268130001`,
  tipoComunicacao: 'Intimação',
  tipoDocumento: null,
  classe: { codigo: null, nome: null },
  meio: 'diario',
  meioDescricao: null,
  dataDisponibilizacao: '2026-09-16',
  texto: 'Texto sintético',
  link: null,
  ativa: true,
  cancelamento: null,
  destinatarios: [],
  advogados: [],
  advogadoConsultado: {
    nome: 'ADVOGADA SINTÉTICA',
    oab: { numero: '123456', sufixo: suffix, uf: 'MG' },
  },
  correspondenciaOab: 'confirmada',
});

const result = (comunicacoes: Comunicacao[]): ResultadoConsulta => ({
  oabs: [],
  periodo: { inicio: '2026-09-01', fim: '2026-09-16' },
  escopo: 'nacional',
  comunicacoes,
  naoConfirmadas: 0,
  consultadoEm: '2026-09-16T12:00:00.000Z',
  tribunaisDefasados: [],
});

test('djen worker env: intervalo padrão de 60 min e validação na inicialização', () => {
  expect(loadDjenWorkerEnvironment({})).toEqual({
    enabled: false,
    intervalMinutes: 60,
  });
  expect(
    loadDjenWorkerEnvironment({
      JURIDICO_ENABLE_DJEN: 'true',
      JURIDICO_DJEN_INTERVAL_MINUTES: '30',
    }),
  ).toEqual({ enabled: true, intervalMinutes: 30 });
  for (const invalid of ['5', 'abc', '2000', '12.5'])
    expect(() =>
      loadDjenWorkerEnvironment({ JURIDICO_DJEN_INTERVAL_MINUTES: invalid }),
    ).toThrow('JURIDICO_DJEN_INTERVAL_MINUTES');
});

test('djen worker: data do DJEN é a data civil de Brasília, não UTC', () => {
  // 01:30 UTC do dia 17 ainda é dia 16 em Brasília.
  expect(brazilDate(new Date('2026-09-17T01:30:00Z'))).toBe('2026-09-16');
  expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
});

test('djen worker: primeira varredura só cria referência; depois recobre desde antes da cobertura', () => {
  const first = sweepPeriods(
    { coveredUntil: null, identities: [identity('a', '', null)] },
    '2026-09-16',
  );
  expect(first.regular).toBeNull();
  expect(first.baseline).toEqual({
    inicio: addDays('2026-09-16', -(DJEN_BASELINE_DAYS - 1)),
    fim: '2026-09-16',
  });

  // Worker parado desde julho: a janela volta até antes de julho, sem buraco.
  const late = sweepPeriods(
    {
      coveredUntil: '2026-07-01',
      identities: [identity('a', '', '2026-07-01T00:00:00Z')],
    },
    '2026-09-16',
  );
  expect(late).toEqual({
    regular: { inicio: '2026-06-27', fim: '2026-09-16' },
    baseline: null,
  });

  const mixed = sweepPeriods(
    {
      coveredUntil: '2026-09-16',
      identities: [
        identity('a', '', '2026-09-01T00:00:00Z'),
        identity('b', 'N', null),
      ],
    },
    '2026-09-16',
  );
  expect(mixed.regular?.inicio).toBe('2026-09-12');
  expect(mixed.baseline).not.toBeNull();
});

function fakeStore(job: DjenSweepJob | null) {
  const calls = {
    claims: 0,
    completed: [] as DjenSweepOutcome[],
    failed: [] as string[],
  };
  const store = {
    async claimSweep() {
      calls.claims++;
      return job;
    },
    async renewSweep() {
      return true;
    },
    async completeSweep(_job: DjenSweepJob, outcome: DjenSweepOutcome) {
      calls.completed.push(outcome);
      return {
        inserted: 2,
        baselineInserted: 0,
        canceled: false,
        links: [
          {
            caseId: 'case-with-client',
            communicationId: 'communication-1',
            djenId: 1,
            query: 'REQUESTED' as const,
            notified: 2,
          },
          {
            caseId: 'case-without-client',
            communicationId: 'communication-2',
            djenId: 2,
            query: 'NO_ACTIVE_GRANT' as const,
            notified: 1,
          },
        ],
      };
    },
    async failSweep(_job: DjenSweepJob, code: string) {
      calls.failed.push(code);
    },
  } satisfies Pick<
    JudicialDjenStore,
    'claimSweep' | 'renewSweep' | 'completeSweep' | 'failSweep'
  >;
  return { store, calls };
}

const job: DjenSweepJob = {
  organizationId: 'office',
  userId: 'lawyer',
  leaseToken: 'token',
  coveredUntil: '2026-09-15',
  identities: [
    identity('known', '', '2026-09-01T00:00:00Z'),
    identity('new', 'N', null),
  ],
};

test('djen worker: identidades com e sem referência são consultadas separadas e gravadas no recorte certo', async () => {
  const { store, calls } = fakeStore(job);
  const queries: ConsultaPorOab[] = [];
  const client = {
    async consultar(input: ConsultaPorOab) {
      queries.push(input);
      const suffix = input.oabs?.[0]?.sufixo ?? '';
      return result([communication(suffix ? 2 : 1, suffix)]);
    },
  };
  const processor = new DjenSweepProcessor(store, client, {
    intervalMinutes: 60,
    now: () => new Date('2026-09-16T15:00:00Z'),
  });
  const info: string[] = [];
  const warnings: string[] = [];
  const [log, warn] = [console.log, console.warn];
  console.log = (line: string) => info.push(line);
  console.warn = (line: string) => warnings.push(line);
  try {
    await processor.tick();
  } finally {
    [console.log, console.warn] = [log, warn];
  }

  // Cada intimação ligada a processo fica no log só com ids internos; sem
  // contato autorizado, o aviso diz que a consulta não foi pedida.
  expect(info.map((line) => JSON.parse(line))).toEqual([
    {
      event: 'judicial.case_intimation.linked',
      organizationId: 'office',
      userId: 'lawyer',
      caseId: 'case-with-client',
      communicationId: 'communication-1',
      query: 'REQUESTED',
      notified: 2,
    },
  ]);
  expect(warnings.map((line) => JSON.parse(line))).toMatchObject([
    {
      event: 'judicial.case_intimation.query_not_requested',
      caseId: 'case-without-client',
      query: 'NO_ACTIVE_GRANT',
    },
  ]);
  expect([...info, ...warnings].join('\n')).not.toContain('123456');

  expect(queries.map((q) => q.oabs?.map((o) => o.sufixo))).toEqual([
    [''],
    ['N'],
  ]);
  expect(queries[0]?.periodo).toEqual({
    inicio: '2026-09-11',
    fim: '2026-09-16',
  });
  expect(calls.failed).toEqual([]);
  const [outcome] = calls.completed;
  expect(outcome?.regular.map((r) => r.matchedOab)).toEqual(['123456/MG']);
  expect(outcome?.baseline.map((r) => r.matchedOab)).toEqual(['123456N/MG']);
  expect(outcome?.baselineIdentityIds).toEqual(['new']);
  expect(outcome?.coveredUntil).toBe('2026-09-16');
});

test('djen worker: falha na coleta registra o código e nunca grava resultado parcial', async () => {
  const { store, calls } = fakeStore(job);
  let queries = 0;
  const client = {
    async consultar() {
      queries++;
      if (queries === 2)
        throw new DjenError('DJEN_VARREDURA_INCOMPLETA', 'sintético 123/MG');
      return result([communication(1, '')]);
    },
  };
  const logged: string[] = [];
  const original = console.error;
  console.error = (line: string) => logged.push(line);
  try {
    const processor = new DjenSweepProcessor(store, client, {
      intervalMinutes: 60,
    });
    await Promise.all([processor.tick(), processor.tick()]);
    await processor.stop();
    await processor.tick();
  } finally {
    console.error = original;
  }
  expect(calls.claims).toBe(1);
  expect(calls.completed).toHaveLength(0);
  expect(calls.failed).toEqual(['DJEN_VARREDURA_INCOMPLETA']);
  // O log não carrega a mensagem do DjenError (que cita a OAB).
  expect(logged.join('\n')).not.toContain('123/MG');
  expect(logged.join('\n')).toContain('DJEN_VARREDURA_INCOMPLETA');
});

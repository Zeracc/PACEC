import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, expect, test } from 'bun:test';

import {
  type DjenCommunicationRecord,
  type DjenSweepJob,
  JudicialDjenStore,
} from './djen.js';
import { JudicialStore } from './index.js';

// Real SQL engine (Postgres WASM) aplicando as migrations reais; dados
// sintéticos. Não substitui teste de concorrência entre processos.
const db = new PGlite();
const store = new JudicialStore('postgresql://unused:unused@localhost/unused');
Object.defineProperty(store, 'pool', {
  value: {
    async query(sql: string, params?: unknown[]) {
      const result = await db.query(sql, params);
      return {
        rows: result.rows,
        rowCount: result.rows.length || result.affectedRows || 0,
      };
    },
    async connect() {
      return { ...this, release() {} };
    },
    async end() {
      await db.close();
    },
  },
});
const djen = new JudicialDjenStore(store);

const org = randomUUID();
const otherOrg = randomUUID();
const admin = randomUUID();
const lawyer = randomUUID();
const secondLawyer = randomUUID();
const inactiveLawyer = randomUUID();
const outsider = randomUUID();

beforeAll(async () => {
  const prisma = new URL(
    '../../juridico-database/prisma/migrations/',
    import.meta.url,
  );
  for (const name of (await readdir(prisma)).sort()) {
    if (name === 'migration_lock.toml') continue;
    await db.exec(
      await readFile(new URL(name + '/migration.sql', prisma), 'utf8'),
    );
  }
  const judicial = new URL('../migrations/', import.meta.url);
  const files = (await readdir(judicial))
    .filter((name) => name.endsWith('.sql'))
    .sort();
  for (const name of files)
    await db.exec(await readFile(new URL(name, judicial), 'utf8'));
  // migrate.ts reaplica tudo a cada execução: a 009 precisa ser idempotente.
  for (const name of files.filter((n) => n.startsWith('009_')))
    await db.exec(await readFile(new URL(name, judicial), 'utf8'));

  for (const id of [org, otherOrg])
    await db.query(
      'INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES($1,$2,$3,now())',
      [id, 'Escritório sintético', id],
    );
  for (const [id, organization, active] of [
    [admin, org, true],
    [lawyer, org, true],
    [secondLawyer, org, true],
    [inactiveLawyer, org, false],
    [outsider, otherOrg, true],
  ] as const)
    await db.query(
      'INSERT INTO "User"(id,"organizationId",email,name,"passwordHash",role,"isActive","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7,now())',
      [
        id,
        organization,
        `${id}@example.test`,
        `Pessoa ${id.slice(0, 4)}`,
        'unused',
        'OWNER',
        active,
      ],
    );
}, 60000);
afterAll(() => store.close());

const record = (
  djenId: number,
  matchedOab: string | null = '123456/MG',
  availableOn = '2026-09-14',
): DjenCommunicationRecord => ({
  djenId,
  hash: `hash-${djenId}`,
  tribunal: 'TJMG',
  courtUnit: 'Vara sintética',
  processNumber: `0000${djenId}-00.2026.8.13.0001`,
  communicationType: 'Intimação',
  documentType: 'Intimação',
  medium: 'diario',
  availableOn,
  content: `Conteúdo sintético ${djenId}`,
  link: null,
  active: true,
  cancellation: null,
  recipients: [{ nome: 'PARTE SINTÉTICA', polo: 'A' }],
  lawyers: [{ nome: 'ADVOGADA SINTÉTICA' }],
  matchedOab,
});

async function notifications(userId: string) {
  return (
    await db.query<{ title: string }>(
      `SELECT title FROM "Notification" WHERE "userId"=$1 AND type='JUDICIAL_DJEN_COMMUNICATION' ORDER BY "createdAt"`,
      [userId],
    )
  ).rows;
}

async function claimFor(userId: string): Promise<DjenSweepJob> {
  await djen.requestSweep(org, admin, userId);
  const job = await djen.claimSweep();
  if (!job || job.userId !== userId)
    throw new Error('esperava varredura do advogado');
  return job;
}

test('DJEN SQL: OAB confirmada só para usuário ativo do próprio escritório, sem duplicar identidade ativa', async () => {
  await expect(
    djen.confirmOab(org, admin, outsider, {
      number: '123456',
      suffix: '',
      uf: 'MG',
    }),
  ).rejects.toThrow('JUDICIAL_LAWYER_NOT_FOUND');
  await expect(
    djen.confirmOab(org, admin, inactiveLawyer, {
      number: '123456',
      suffix: '',
      uf: 'MG',
    }),
  ).rejects.toThrow('JUDICIAL_LAWYER_NOT_FOUND');

  const created = await djen.confirmOab(org, admin, lawyer, {
    number: '123456',
    suffix: '',
    uf: 'MG',
  });
  expect(created.user_id).toBe(lawyer);

  // Mesma identidade para outro advogado do escritório: recusada.
  await expect(
    djen.confirmOab(org, admin, secondLawyer, {
      number: '123456',
      suffix: '',
      uf: 'MG',
    }),
  ).rejects.toThrow('DJEN_OAB_ALREADY_LINKED');
  // Sufixo é outra identidade: aceita (a confirmação humana é que decide).
  await djen.confirmOab(org, admin, lawyer, {
    number: '123456',
    suffix: 'N',
    uf: 'MG',
  });
  // O banco também recusa seccional inexistente, mesmo sem passar pela API.
  await expect(
    djen.confirmOab(org, admin, secondLawyer, {
      number: '999',
      suffix: '',
      uf: 'XX',
    }),
  ).rejects.toThrow();

  const audit = await db.query(
    "SELECT count(*)::int AS n FROM judicial.audit WHERE organization_id=$1 AND action='DJEN_OAB_CONFIRMED'",
    [org],
  );
  expect((audit.rows[0] as { n: number }).n).toBe(2);
});

test('DJEN SQL: varredura inicial cria referência sem alertar; a seguinte alerta só o inédito', async () => {
  const first = await claimFor(lawyer);
  expect(first.identities.map((i) => `${i.number}${i.suffix}`)).toEqual([
    '123456',
    '123456N',
  ]);
  expect(first.identities.every((i) => i.baselineAt === null)).toBe(true);
  // Lease vigente: ninguém mais pega o mesmo advogado.
  expect(await djen.claimSweep()).toBeNull();

  const baseline = await djen.completeSweep(first, {
    coveredUntil: '2026-09-14',
    regular: [],
    baseline: [record(1), record(2, '123456N/MG')],
    baselineIdentityIds: first.identities.map((i) => i.id),
    staleTribunals: [],
    nextRunInMinutes: 60,
  });
  expect(baseline).toEqual({
    inserted: 0,
    baselineInserted: 2,
    canceled: false,
    links: [],
  });
  expect(await notifications(lawyer)).toHaveLength(0);
  expect(
    await djen.listCommunications(org, { userId: lawyer, pendingOnly: true }),
  ).toHaveLength(0);

  const second = await claimFor(lawyer);
  expect(second.coveredUntil).toBe('2026-09-14');
  expect(second.identities.every((i) => i.baselineAt !== null)).toBe(true);
  const regular = await djen.completeSweep(second, {
    coveredUntil: '2026-09-15',
    // 1 já conhecida (referência), 3 inédita.
    regular: [record(1), record(3, '123456/MG', '2026-09-15')],
    baseline: [],
    baselineIdentityIds: [],
    staleTribunals: null,
    nextRunInMinutes: 60,
  });
  expect(regular.inserted).toBe(1);
  expect((await notifications(lawyer)).map((n) => n.title)).toEqual([
    '1 nova comunicação no DJEN',
  ]);

  // Repetir o mesmo resultado não duplica nem realerta.
  const repeat = await claimFor(lawyer);
  await djen.completeSweep(repeat, {
    coveredUntil: '2026-09-15',
    regular: [record(1), record(3, '123456/MG', '2026-09-15')],
    baseline: [],
    baselineIdentityIds: [],
    staleTribunals: null,
    nextRunInMinutes: 60,
  });
  expect(await notifications(lawyer)).toHaveLength(1);
  const pending = await djen.listCommunications(org, {
    userId: lawyer,
    pendingOnly: true,
  });
  expect(pending.map((c) => Number(c.djen_id))).toEqual([3]);
  expect(pending[0].available_on).toBe('2026-09-15');
});

test('DJEN SQL: identidade nova ganha referência própria, e o recorte regular prevalece', async () => {
  await djen.confirmOab(org, admin, lawyer, {
    number: '123456',
    suffix: 'A',
    uf: 'MG',
  });
  const job = await claimFor(lawyer);
  const nova = job.identities.find((i) => i.suffix === 'A');
  expect(nova?.baselineAt).toBeNull();
  const result = await djen.completeSweep(job, {
    coveredUntil: '2026-09-16',
    // 10 chegou pelas identidades antigas (novidade) e pela nova (referência).
    regular: [record(10, '123456/MG', '2026-09-16')],
    baseline: [
      record(10, '123456A/MG', '2026-09-16'),
      record(11, '123456A/MG', '2026-08-20'),
    ],
    baselineIdentityIds: [nova!.id],
    staleTribunals: [],
    nextRunInMinutes: 60,
  });
  expect(result).toEqual({
    inserted: 1,
    baselineInserted: 1,
    canceled: false,
    links: [],
  });
  const rows = await djen.listCommunications(org, { userId: lawyer });
  const byId = new Map(rows.map((r) => [Number(r.djen_id), r]));
  expect(byId.get(10)?.baseline).toBe(false);
  expect(byId.get(11)?.baseline).toBe(true);
});

test('DJEN SQL: revogação durante a coleta impede gravar comunicações daquela identidade', async () => {
  await djen.confirmOab(org, admin, secondLawyer, {
    number: '777',
    suffix: '',
    uf: 'SP',
  });
  const oabs = await db.query<{ id: string }>(
    'SELECT id FROM judicial.lawyer_oabs WHERE user_id=$1 AND revoked_at IS NULL',
    [secondLawyer],
  );
  const job = await claimFor(secondLawyer);
  await djen.revokeOab(org, admin, oabs.rows[0]!.id);
  const result = await djen.completeSweep(job, {
    coveredUntil: '2026-09-16',
    regular: [],
    baseline: [record(20, '777/SP')],
    baselineIdentityIds: [oabs.rows[0]!.id],
    staleTribunals: [],
    nextRunInMinutes: 60,
  });
  expect(result).toEqual({
    inserted: 0,
    baselineInserted: 0,
    canceled: true,
    links: [],
  });
  expect(
    await djen.listCommunications(org, { userId: secondLawyer }),
  ).toHaveLength(0);
  // Sem identidade ativa, não entra mais na fila.
  await expect(djen.requestSweep(org, admin, secondLawyer)).rejects.toThrow(
    'DJEN_SWEEP_NOT_AVAILABLE',
  );
});

test('DJEN SQL: falha não avança a cobertura; lease perdida não grava nada', async () => {
  const job = await claimFor(lawyer);
  const before = await db.query<{ covered_until: string }>(
    'SELECT covered_until::text AS covered_until FROM judicial.djen_sweeps WHERE user_id=$1',
    [lawyer],
  );
  await djen.failSweep(job, 'DJEN_INDISPONIVEL', 60);
  const after = await db.query<{
    covered_until: string;
    failures: number;
    last_error_code: string;
    lease_token: string | null;
    later: boolean;
  }>(
    `SELECT covered_until::text AS covered_until, failures, last_error_code, lease_token,
       next_run_at > now() AS later
     FROM judicial.djen_sweeps WHERE user_id=$1`,
    [lawyer],
  );
  expect(after.rows[0]).toMatchObject({
    covered_until: before.rows[0]!.covered_until,
    failures: 1,
    last_error_code: 'DJEN_INDISPONIVEL',
    lease_token: null,
    later: true,
  });

  // O token antigo não vale mais.
  await expect(
    djen.completeSweep(job, {
      coveredUntil: '2026-09-30',
      regular: [record(99)],
      baseline: [],
      baselineIdentityIds: [],
      staleTribunals: [],
      nextRunInMinutes: 60,
    }),
  ).rejects.toThrow('LEASE_LOST');
  const leaked = await djen.listCommunications(org, { userId: lawyer });
  expect(leaked.some((c) => Number(c.djen_id) === 99)).toBe(false);

  // Sucesso seguinte zera falhas; cobertura nunca anda para trás.
  const next = await claimFor(lawyer);
  await djen.completeSweep(next, {
    coveredUntil: '2026-09-01',
    regular: [],
    baseline: [],
    baselineIdentityIds: [],
    staleTribunals: [],
    nextRunInMinutes: 60,
  });
  const final = await db.query<{ covered_until: string; failures: number }>(
    'SELECT covered_until::text AS covered_until, failures FROM judicial.djen_sweeps WHERE user_id=$1',
    [lawyer],
  );
  expect(final.rows[0]).toMatchObject({
    covered_until: before.rows[0]!.covered_until,
    failures: 0,
  });
});

test('DJEN SQL: leitura e ciência isoladas por escritório', async () => {
  const [pending] = await djen.listCommunications(org, {
    userId: lawyer,
    pendingOnly: true,
  });
  expect(pending).toBeDefined();
  expect(await djen.listCommunications(otherOrg)).toHaveLength(0);
  await expect(
    djen.acknowledge(otherOrg, outsider, pending.id),
  ).rejects.toThrow('DJEN_COMMUNICATION_NOT_FOUND');

  // Advogado sem papel de gestão só dá ciência no que é dele.
  await expect(
    djen.acknowledge(org, secondLawyer, pending.id, secondLawyer),
  ).rejects.toThrow('DJEN_COMMUNICATION_NOT_FOUND');
  await djen.acknowledge(org, admin, pending.id);
  const after = await djen.listCommunications(org, {
    userId: lawyer,
    pendingOnly: true,
  });
  expect(after.some((c) => c.id === pending.id)).toBe(false);

  const lawyers = await djen.listLawyers(org);
  const row = lawyers.find((l) => l.id === lawyer);
  expect(row.oabs.map((o: { suffix: string }) => o.suffix)).toEqual([
    '',
    'N',
    'A',
  ]);
  expect(lawyers.some((l) => l.id === inactiveLawyer)).toBe(false);
  expect(lawyers.some((l) => l.id === outsider)).toBe(false);
});

test('DJEN SQL: processos da OAB agrupados pelo número CNJ, ligados só ao processo do próprio escritório', async () => {
  // Advogado com uma comunicação por processo: novas contam, referência e
  // já lidas não.
  const own = await djen.listLawyerProcesses(org, lawyer);
  const byDjen = (id: number) =>
    own.find((p) => p.digits === record(id).processNumber.replace(/\D/g, ''));
  expect(own).toHaveLength(5);
  // A 10 recebeu ciência no teste anterior; a 3 segue nova.
  expect(byDjen(3)).toMatchObject({ communications: 1, pending: 1 });
  expect(byDjen(10)).toMatchObject({ communications: 1, pending: 0 });
  expect(byDjen(1)).toMatchObject({ communications: 1, pending: 0 });

  await djen.confirmOab(org, admin, admin, {
    number: '555',
    suffix: '',
    uf: 'RJ',
  });
  const job = await claimFor(admin);
  const tjmg = '9000002-42.2026.8.13.9999';
  const tjsp = '1234567-89.2025.8.26.0100';
  await djen.completeSweep(job, {
    coveredUntil: '2026-09-16',
    regular: [],
    baseline: [
      { ...record(30, '555/RJ', '2026-09-10'), processNumber: tjmg },
      // Mesmo processo gravado sem máscara por outro tribunal.
      {
        ...record(31, '555/RJ', '2026-09-12'),
        tribunal: 'TRF1',
        processNumber: tjmg.replace(/\D/g, ''),
      },
      { ...record(32, '555/RJ', '2026-09-11'), processNumber: tjsp },
      // Edital sem número de processo não vira linha.
      { ...record(33, '555/RJ', '2026-09-11'), processNumber: '' },
    ],
    baselineIdentityIds: job.identities.map((i) => i.id),
    staleTribunals: [],
    nextRunInMinutes: 60,
  });
  const registered = await store.createCase(org, admin, tjmg, 'Caso sintético');
  // Mesmo número em outro escritório não é o processo deste.
  await store.createCase(otherOrg, outsider, tjsp, 'Caso de outro escritório');

  const processes = await djen.listLawyerProcesses(org, admin);
  expect(processes).toHaveLength(2);
  expect(processes[0]).toMatchObject({
    digits: tjmg.replace(/\D/g, ''),
    process_number: tjmg.replace(/\D/g, ''),
    communications: 2,
    pending: 0,
    last_available_on: '2026-09-12',
    case_id: registered.id,
    case_title: 'Caso sintético',
  });
  expect([...processes[0].tribunals].sort()).toEqual(['TJMG', 'TRF1']);
  expect(processes[1]).toMatchObject({
    process_number: tjsp,
    communications: 1,
    case_id: null,
  });

  // Nada de outro advogado nem de outro escritório.
  expect(
    (await djen.listLawyerProcesses(org, lawyer)).some(
      (p) => p.digits === tjmg.replace(/\D/g, ''),
    ),
  ).toBe(false);
  expect(await djen.listLawyerProcesses(otherOrg, admin)).toHaveLength(0);
});

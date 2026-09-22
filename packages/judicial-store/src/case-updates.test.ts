import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';
import {
  CASE_UPDATE_NONE_PENDING,
  formatCaseUpdateNotice,
} from '@pacec/judicial';
import { afterAll, beforeAll, expect, test } from 'bun:test';

import { JudicialCaseUpdateStore } from './case-updates.js';
import {
  type DjenCommunicationRecord,
  type DjenSweepJob,
  JudicialDjenStore,
} from './djen.js';
import { JudicialMessagingStore, JudicialStore } from './index.js';

// Real SQL engine (Postgres WASM) com as migrations reais; dados sintéticos.
// Não substitui teste de concorrência entre processos.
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
const updates = new JudicialCaseUpdateStore(store);
const messaging = new JudicialMessagingStore(store);

const org = randomUUID();
const otherOrg = randomUUID();
const admin = randomUUID();
const lawyer = randomUUID();
const responsible = randomUUID();
const secondLawyer = randomUUID();
const unrelated = randomUUID();
const outsider = randomUUID();
const clientPhone = '+5531999990001';
// A Meta entrega o mesmo celular sem o nono dígito.
const clientPhoneFromMeta = '+553199990001';
const instance = 'legal-instance';

const numberA = '5000001-00.2026.8.13.0001';
const numberB = '5000002-00.2026.8.13.0001';
const numberC = '5000003-00.2026.8.13.0001';
const numberD = '5000004-00.2026.8.13.0001';
let caseA = '';
let caseB = '';
let caseC = '';
let caseD = '';
let grantA = '';
let grantC = '';
let grantD = '';

async function contact(organization: string, phone: string, name: string) {
  const id = randomUUID();
  await db.query(
    'INSERT INTO "Contact"(id,"organizationId",phone,name,"updatedAt") VALUES($1,$2,$3,$4,now())',
    [id, organization, phone, name],
  );
  return id;
}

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
  // migrate.ts reaplica tudo a cada execução: a 010 precisa ser idempotente.
  for (const name of files.filter((n) => n.startsWith('010_')))
    await db.exec(await readFile(new URL(name, judicial), 'utf8'));

  for (const id of [org, otherOrg])
    await db.query(
      'INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES($1,$2,$3,now())',
      [id, 'Escritório sintético', id],
    );
  for (const [id, organization, role] of [
    [admin, org, 'OWNER'],
    [lawyer, org, 'AGENT'],
    [responsible, org, 'AGENT'],
    [secondLawyer, org, 'AGENT'],
    [unrelated, org, 'AGENT'],
    [outsider, otherOrg, 'OWNER'],
  ] as const)
    await db.query(
      'INSERT INTO "User"(id,"organizationId",email,name,"passwordHash",role,"updatedAt") VALUES($1,$2,$3,$4,$5,$6,now())',
      [id, organization, `${id}@example.test`, `Pessoa ${id}`, 'x', role],
    );

  const client = await contact(org, clientPhone, 'Cliente Sintética');
  const a = await store.createCaseWithGrant(
    org,
    admin,
    numberA,
    'Processo A',
    client,
  );
  caseA = a.case.id;
  grantA = a.grant.id;
  await store.assignLawyer(org, admin, caseA, responsible);
  // Processo B: vínculo revogado, sem ninguém autorizado.
  const b = await store.createCaseWithGrant(
    org,
    admin,
    numberB,
    'Processo B',
    await contact(org, '+5531999990002', 'Cliente Revogada'),
  );
  caseB = b.case.id;
  await store.revoke(org, admin, b.grant.id);
  const c = await store.createCaseWithGrant(
    org,
    admin,
    numberC,
    'Processo C',
    await contact(org, '+5531999990003', 'Cliente Que Sai'),
  );
  caseC = c.case.id;
  grantC = c.grant.id;
  const d = await store.createCaseWithGrant(
    org,
    admin,
    numberD,
    'Processo D',
    await contact(org, '+5531999990004', 'Cliente Revogável'),
  );
  caseD = d.case.id;
  grantD = d.grant.id;
  // Outro escritório com o mesmo número CNJ do processo A.
  await store.createCaseWithGrant(
    otherOrg,
    outsider,
    numberA,
    'Processo de outro escritório',
    await contact(otherOrg, '+5511999990009', 'Cliente de Fora'),
  );

  // Primeira varredura de cada identidade: referência. A publicação 1 é do
  // processo A e não pode virar alerta.
  for (const [userId, number, organization, actor] of [
    [lawyer, '123456', org, admin],
    [secondLawyer, '654321', org, admin],
    [outsider, '123456', otherOrg, outsider],
  ] as const) {
    await djen.confirmOab(organization, actor, userId, {
      number,
      suffix: '',
      uf: 'MG',
    });
    const job = await claimFor(organization, userId);
    await djen.completeSweep(
      job,
      sweep(organization === org ? [record(1, numberA)] : [], true, job),
    );
  }
}, 60000);
afterAll(() => store.close());

const record = (
  djenId: number,
  processNumber: string,
  matchedOab: string | null = '123456/MG',
): DjenCommunicationRecord => ({
  djenId,
  hash: `hash-${djenId}`,
  tribunal: 'TJMG',
  courtUnit: 'Vara sintética',
  processNumber,
  communicationType: 'Intimação',
  documentType: null,
  medium: 'diario',
  availableOn: '2026-09-15',
  content: `INTEIRO TEOR SINTÉTICO ${djenId} COM CPF 000.000.000-00`,
  link: null,
  active: true,
  cancellation: null,
  recipients: [],
  lawyers: [],
  matchedOab,
});

function sweep(
  records: DjenCommunicationRecord[],
  baseline: boolean,
  job: DjenSweepJob,
) {
  return {
    coveredUntil: '2026-09-15',
    regular: baseline ? [] : records,
    baseline: baseline ? records : [],
    baselineIdentityIds: baseline ? job.identities.map((i) => i.id) : [],
    staleTribunals: [],
    nextRunInMinutes: 60,
  };
}

async function claimFor(organization: string, userId: string) {
  await djen.requestSweep(
    organization,
    organization === org ? admin : outsider,
    userId,
  );
  const job = await djen.claimSweep();
  if (!job || job.userId !== userId) throw new Error('varredura esperada');
  return job;
}

async function notificationTitles(userId: string, type: string) {
  return (
    await db.query<{ title: string }>(
      'SELECT title FROM "Notification" WHERE "userId"=$1 AND type=$2 ORDER BY "createdAt", title',
      [userId, type],
    )
  ).rows.map((row) => row.title);
}

type Sent = { text: string; receivedAt: Date; interactive?: unknown };
async function dispatch() {
  const sent: Sent[] = [];
  await messaging.dispatchOne(org, instance, async (input) => {
    sent.push(input);
    return { providerMessageId: `provider-${randomUUID()}` };
  });
  return sent;
}

test('intimação de processo cadastrado alerta dono da OAB e responsável, enfileira consulta e não repete', async () => {
  const job = await claimFor(org, lawyer);
  const result = await djen.completeSweep(
    job,
    sweep(
      [
        record(1, numberA), // referência já gravada: não alerta
        record(2, numberA),
        record(3, '5999999-00.2026.8.13.0001'), // processo não cadastrado
        record(4, numberB),
      ],
      false,
      job,
    ),
  );
  expect(result.inserted).toBe(3);
  expect(
    result.links.map(({ caseId, djenId, query, notified }) => ({
      caseId,
      djenId,
      query,
      notified,
    })),
  ).toEqual([
    { caseId: caseA, djenId: 2, query: 'REQUESTED', notified: 2 },
    { caseId: caseB, djenId: 4, query: 'NO_ACTIVE_GRANT', notified: 1 },
  ]);

  expect(await notificationTitles(lawyer, 'JUDICIAL_CASE_INTIMATION')).toEqual([
    // Vínculo revogado: o alerta não cita quem perdeu o acesso.
    `Nova intimação relacionada ao processo ${numberB}.`,
    'Nova intimação relacionada ao processo de Cliente Sintética.',
  ]);
  expect(
    await notificationTitles(responsible, 'JUDICIAL_CASE_INTIMATION'),
  ).toEqual(['Nova intimação relacionada ao processo de Cliente Sintética.']);
  // O alerta geral conta só a publicação sem processo cadastrado.
  expect(
    await notificationTitles(lawyer, 'JUDICIAL_DJEN_COMMUNICATION'),
  ).toEqual(['1 nova comunicação no DJEN']);

  const queries = await db.query<{ status: string; request_key: string }>(
    'SELECT status, request_key FROM judicial.queries WHERE organization_id=$1 AND case_id=$2',
    [org, caseA],
  );
  expect(queries.rows).toEqual([
    { status: 'PENDING', request_key: `djen:2:${caseA}` },
  ]);
  // Processo com o mesmo número em outro escritório não é tocado.
  expect(
    await notificationTitles(outsider, 'JUDICIAL_CASE_INTIMATION'),
  ).toEqual([]);
  expect(
    (
      await db.query(
        'SELECT 1 FROM judicial.queries WHERE organization_id=$1',
        [otherOrg],
      )
    ).rows,
  ).toHaveLength(0);

  // A mesma varredura de novo não duplica alerta nem consulta.
  const repeat = await claimFor(org, lawyer);
  const again = await djen.completeSweep(
    repeat,
    sweep([record(2, numberA), record(4, numberB)], false, repeat),
  );
  expect(again.links).toEqual([]);
  expect(
    await notificationTitles(lawyer, 'JUDICIAL_CASE_INTIMATION'),
  ).toHaveLength(2);

  // Intimações mostra o processo e o cliente ligados à publicação.
  const listed = await djen.listCommunications(org, { userId: lawyer });
  const byDjen = new Map(listed.map((row) => [Number(row.djen_id), row]));
  expect(byDjen.get(2)).toMatchObject({
    case_id: caseA,
    client_names: 'Cliente Sintética',
  });
  expect(byDjen.get(3)?.case_id).toBeNull();
});

test('mesma publicação recebida por dois advogados: um alerta por pessoa e uma única consulta', async () => {
  const job = await claimFor(org, secondLawyer);
  const result = await djen.completeSweep(
    job,
    sweep([record(2, numberA, '654321/MG')], false, job),
  );
  expect(result.links).toMatchObject([
    { caseId: caseA, query: 'REQUESTED', notified: 1 },
  ]);
  expect(
    await notificationTitles(secondLawyer, 'JUDICIAL_CASE_INTIMATION'),
  ).toHaveLength(1);
  // O responsável já foi avisado pela primeira chegada.
  expect(
    await notificationTitles(responsible, 'JUDICIAL_CASE_INTIMATION'),
  ).toHaveLength(1);
  expect(await store.listQueries(org, caseA)).toHaveLength(1);

  const [item, ...rest] = await updates.listForCase(org, caseA);
  expect(rest).toEqual([]);
  expect(item).toMatchObject({
    djen_id: '2',
    pending: true,
    matched: true,
    movement: 'Publicação de intimação',
    headline: 'Nova intimação relacionada ao processo de Cliente Sintética.',
    action: 'Revisar e decidir se deseja comunicar o cliente.',
    query_status: 'PENDING',
    notice_id: null,
  });
  expect(item!.lawyer_names.split(', ').sort()).toHaveLength(2);
  expect(item!.draft).toContain(numberA);
  expect(item!.draft).not.toContain('CPF');
  // Referência (publicação 1) não aparece como intimação para decidir.
  expect(await updates.listForCase(otherOrg, caseA)).toEqual([]);
});

test('aviso: permissão, vínculo do próprio processo, aviso único e ciência registrada', async () => {
  const base = {
    caseId: caseA,
    djenId: '2',
    grantId: grantA,
    summary: 'Resumo revisado pelo advogado.',
    instanceId: instance,
    recipientConfirmed: false,
  };
  await expect(
    updates.approveNotice(org, unrelated, {
      ...base,
      onlyForUserId: unrelated,
    }),
  ).rejects.toThrow('CASE_INTIMATION_FORBIDDEN');
  await expect(updates.approveNotice(otherOrg, outsider, base)).rejects.toThrow(
    'CASE_INTIMATION_NOT_FOUND',
  );
  await expect(
    updates.approveNotice(org, admin, { ...base, grantId: grantC }),
  ).rejects.toThrow('JUDICIAL_ACCESS_DENIED');
  await expect(
    updates.approveNotice(org, admin, { ...base, djenId: '1' }),
  ).rejects.toThrow('CASE_INTIMATION_BASELINE');
  await expect(
    updates.approveNotice(org, admin, { ...base, summary: '   ' }),
  ).rejects.toThrow('CASE_UPDATE_SUMMARY_REQUIRED');

  // O responsável pelo processo decide mesmo sem ter recebido pela OAB.
  const approved = await updates.approveNotice(org, responsible, {
    ...base,
    onlyForUserId: responsible,
  });
  expect(approved.deliveryId).toBeString();
  await expect(updates.approveNotice(org, admin, base)).rejects.toThrow(
    'CASE_UPDATE_NOTICE_ALREADY_SENT',
  );

  const pending = await djen.listCommunications(org, { pendingOnly: true });
  expect(pending.some((row) => Number(row.djen_id) === 2)).toBe(false);
  const [item] = await updates.listForCase(org, caseA);
  expect(item).toMatchObject({
    pending: false,
    notice_status: 'PENDING',
    notice_summary: 'Resumo revisado pelo advogado.',
    notice_contact_name: 'Cliente Sintética',
  });
  const audit = await db.query(
    "SELECT actor_id FROM judicial.audit WHERE action='CASE_UPDATE_NOTICE_APPROVED' AND entity_id=$1",
    [approved.deliveryId],
  );
  expect(audit.rows).toEqual([{ actor_id: responsible }]);
});

test('WhatsApp: aviso sai sem o conteúdo; resumo só depois de VER e só para o número do vínculo', async () => {
  const [notice] = await dispatch();
  expect(notice?.text).toBe(formatCaseUpdateNotice(numberA));
  expect(notice?.text).not.toContain('Resumo revisado');
  // Cliente nunca escreveu: fora da janela de 24 horas (template na Meta).
  expect(notice?.receivedAt.getTime()).toBe(0);
  expect(notice?.interactive).toMatchObject({
    options: [{ id: 'judicial:update' }],
  });

  // Outro número pede VER: nada é revelado.
  await messaging.accept({
    organizationId: org,
    instanceId: instance,
    externalId: randomUUID(),
    phone: '+5511911112222',
    text: 'VER',
  });
  expect((await dispatch()).map((s) => s.text)).toEqual([
    CASE_UPDATE_NONE_PENDING,
  ]);

  await messaging.accept({
    organizationId: org,
    instanceId: instance,
    externalId: randomUUID(),
    phone: clientPhoneFromMeta,
    text: 'Ver atualização',
    selectionId: 'judicial:update',
  });
  expect((await dispatch()).map((s) => s.text)).toEqual([
    'Resumo revisado pelo advogado.',
  ]);
  const kinds = await db.query<{ kind: string; status: string }>(
    'SELECT kind, status FROM judicial.deliveries WHERE organization_id=$1 AND case_id=$2 ORDER BY created_at',
    [org, caseA],
  );
  expect(kinds.rows).toEqual([
    { kind: 'CASE_UPDATE_NOTICE', status: 'ACCEPTED' },
    { kind: 'CASE_UPDATE_SUMMARY', status: 'ACCEPTED' },
  ]);

  // Resumo já entregue não sai de novo.
  await messaging.accept({
    organizationId: org,
    instanceId: instance,
    externalId: randomUUID(),
    phone: clientPhone,
    text: 'ver',
  });
  expect((await dispatch()).map((s) => s.text)).toEqual([
    CASE_UPDATE_NONE_PENDING,
  ]);
  const [item] = await updates.listForCase(org, caseA);
  expect(item?.summary_released_at).not.toBeNull();
  expect(item?.summary_status).toBe('ACCEPTED');
});

test('OAB fora da lista de advogados: alerta pede conferência e aviso exige confirmação; dentro da janela usa a última mensagem', async () => {
  const job = await claimFor(org, lawyer);
  const result = await djen.completeSweep(
    job,
    sweep([record(5, numberA, null)], false, job),
  );
  expect(result.links).toMatchObject([{ caseId: caseA, djenId: 5 }]);
  expect(
    (await notificationTitles(lawyer, 'JUDICIAL_CASE_INTIMATION')).at(-1),
  ).toBe(
    'Nova intimação relacionada ao processo de Cliente Sintética. Conferir destinatário.',
  );
  const input = {
    caseId: caseA,
    djenId: '5',
    grantId: grantA,
    summary: 'Outro resumo.',
    instanceId: instance,
    recipientConfirmed: false,
  };
  await expect(updates.approveNotice(org, admin, input)).rejects.toThrow(
    'CASE_INTIMATION_RECIPIENT_UNCONFIRMED',
  );
  await updates.approveNotice(org, admin, {
    ...input,
    recipientConfirmed: true,
  });
  const [notice] = await dispatch();
  // O cliente escreveu há pouco: dentro da janela, texto com botão.
  expect(Date.now() - notice!.receivedAt.getTime()).toBeLessThan(60_000);
});

test('opt-out cancela aviso pendente; revogação antes do envio cancela sem enviar', async () => {
  for (const [id, number, userId] of [
    [6, numberC, lawyer],
    [7, numberD, lawyer],
  ] as const) {
    const job = await claimFor(org, userId);
    await djen.completeSweep(job, sweep([record(id, number)], false, job));
  }
  await updates.approveNotice(org, admin, {
    caseId: caseC,
    djenId: '6',
    grantId: grantC,
    summary: 'Resumo C.',
    instanceId: instance,
    recipientConfirmed: false,
  });
  expect(
    await messaging.accept({
      organizationId: org,
      instanceId: instance,
      externalId: randomUUID(),
      phone: '+553199990003',
      text: 'SAIR',
    }),
  ).toEqual({ stopped: true });
  const canceled = await db.query<{ status: string }>(
    "SELECT status FROM judicial.deliveries WHERE case_id=$1 AND kind='CASE_UPDATE_NOTICE'",
    [caseC],
  );
  expect(canceled.rows).toEqual([{ status: 'CANCELED' }]);

  await updates.approveNotice(org, admin, {
    caseId: caseD,
    djenId: '7',
    grantId: grantD,
    summary: 'Resumo D.',
    instanceId: instance,
    recipientConfirmed: false,
  });
  await store.revoke(org, admin, grantD);
  expect(await dispatch()).toEqual([]);
  const revoked = await db.query<{ status: string }>(
    "SELECT status FROM judicial.deliveries WHERE case_id=$1 AND kind='CASE_UPDATE_NOTICE'",
    [caseD],
  );
  expect(revoked.rows).toEqual([{ status: 'CANCELED' }]);
});

test('não comunicar registra a ciência de todos que receberam a publicação', async () => {
  await expect(
    updates.dismiss(org, unrelated, caseB, '4', unrelated),
  ).rejects.toThrow('CASE_INTIMATION_FORBIDDEN');
  await updates.dismiss(org, lawyer, caseB, '4', lawyer);
  const [item] = await updates.listForCase(org, caseB);
  expect(item).toMatchObject({ pending: false, notice_id: null });
  const audit = await db.query(
    "SELECT 1 FROM judicial.audit WHERE action='CASE_INTIMATION_DISMISSED' AND actor_id=$1",
    [lawyer],
  );
  expect(audit.rows).toHaveLength(1);
});

test('cliente sem WhatsApp: intimação consulta o tribunal, mas aviso ao cliente é recusado', async () => {
  const numberE = '5000005-00.2026.8.13.0001';
  const created = await store.createCaseWithClientDocument(
    org,
    admin,
    numberE,
    'Processo E',
    {
      name: 'Cliente Sem Número',
      documentType: 'CPF',
      document: '52998224725',
    },
  );
  const job = await claimFor(org, lawyer);
  const result = await djen.completeSweep(
    job,
    sweep([record(8, numberE)], false, job),
  );
  expect(result.links).toMatchObject([
    { caseId: created.case.id, query: 'REQUESTED' },
  ]);
  const [item] = await updates.listForCase(org, created.case.id);
  expect(item).toMatchObject({
    headline: 'Nova intimação relacionada ao processo de Cliente Sem Número.',
    query_status: 'PENDING',
  });
  await expect(
    updates.approveNotice(org, admin, {
      caseId: created.case.id,
      djenId: '8',
      grantId: created.grant.id,
      summary: 'Resumo E.',
      instanceId: instance,
      recipientConfirmed: false,
    }),
  ).rejects.toThrow('JUDICIAL_ACCESS_DENIED');
  const deliveries = await db.query(
    'SELECT 1 FROM judicial.deliveries WHERE case_id=$1',
    [created.case.id],
  );
  expect(deliveries.rows).toEqual([]);
});

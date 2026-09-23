import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';
import type { JudicialSnapshot } from '@pacec/judicial';
import { afterAll, beforeAll, expect, test } from 'bun:test';

import {
  JudicialMessagingStore,
  JudicialStore,
  panelReplyDelivery,
} from './index.js';

// Real SQL engine (Postgres WASM); not a multi-process locking test.
const db = new PGlite();
const store = new JudicialStore('postgresql://unused:unused@localhost/unused');
const adapter = {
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
};
Object.defineProperty(store, 'pool', { value: adapter });
const org = randomUUID(),
  other = randomUUID(),
  staff = randomUUID(),
  contact = randomUUID(),
  outsider = randomUUID(),
  legalInstance = randomUUID();
beforeAll(async () => {
  const directory = new URL(
    '../../juridico-database/prisma/migrations/',
    import.meta.url,
  );
  for (const name of (await readdir(directory)).sort()) {
    if (name === 'migration_lock.toml') continue;
    await db.exec(
      await readFile(new URL(name + '/migration.sql', directory), 'utf8'),
    );
  }
  // Lido dinamicamente (mesmo padrão do migrate.ts real) em vez de listar
  // cada arquivo à mão — do contrário toda migração nova (ex.:
  // 004_case_alerts.sql) precisaria ser lembrada aqui separadamente, e o
  // teste passaria a rodar contra um schema desatualizado sem avisar.
  const judicialMigrationsDir = new URL('../migrations/', import.meta.url);
  for (const name of (await readdir(judicialMigrationsDir))
    .filter((entry) => entry.endsWith('.sql'))
    .sort())
    await db.exec(await readFile(new URL(name, judicialMigrationsDir), 'utf8'));
  for (const id of [org, other])
    await db.query(
      'INSERT INTO "Organization"(id,name,slug,"updatedAt") VALUES($1,$2,$3,now())',
      [id, 'Synthetic office', id],
    );
  await db.query(
    'INSERT INTO "User"(id,"organizationId",email,name,"passwordHash",role,"updatedAt") VALUES($1,$2,$3,$4,$5,$6,now())',
    [staff, org, 'synthetic@example.test', 'Staff', 'unused', 'OWNER'],
  );
  for (const [id, organization] of [
    [contact, org],
    [outsider, other],
  ])
    await db.query(
      'INSERT INTO "Contact"(id,"organizationId",phone,name,"updatedAt") VALUES($1,$2,$3,$4,now())',
      [id, organization, '+5511999990000', 'Synthetic contact'],
    );
  // Without a token it stays out of webhook/delivery selection, but CRM rows still bind to it.
  await db.query(
    `INSERT INTO "WhatsAppInstance"(id,"organizationId",provider,"externalInstanceId","displayName","updatedAt")
     VALUES($1,$2,'META_CLOUD','legal-instance','Legal instance',now())`,
    [legalInstance, org],
  );
}, 60000);
afterAll(() => store.close());

test('WhatsApp SQL: only configured instances are eligible for webhook and delivery', async () => {
  const incompleteId = randomUUID();
  const configuredId = randomUUID();
  await db.query(
    `INSERT INTO "WhatsAppInstance"(
       id,"organizationId",provider,"externalInstanceId","displayName",
       "accessTokenEncrypted","updatedAt"
     ) VALUES
       ($1,$2,'UAZAPI','incomplete-uazapi','Incomplete UAZAPI',NULL,now()),
       ($3,$2,'META_CLOUD','configured-meta','Configured Meta',$4,now())`,
    [incompleteId, org, configuredId, 'encrypted-test-token'],
  );

  expect(
    await store.findActiveWhatsAppInstance('UAZAPI', 'incomplete-uazapi'),
  ).toBeNull();
  expect(
    await store.findActiveWhatsAppInstance('META_CLOUD', 'configured-meta'),
  ).toMatchObject({
    organizationId: org,
    provider: 'META_CLOUD',
    externalInstanceId: 'configured-meta',
    accessTokenEncrypted: 'encrypted-test-token',
  });
  expect(
    await store.findActiveWhatsAppInstanceForOrganization(org),
  ).toMatchObject({
    provider: 'META_CLOUD',
    externalInstanceId: 'configured-meta',
  });
  expect(await store.listActiveWhatsAppInstances()).toEqual([
    expect.objectContaining({
      provider: 'META_CLOUD',
      externalInstanceId: 'configured-meta',
    }),
  ]);
});

test('SQL: grant isolation, idempotency, collection, revocation and phone changes', async () => {
  const legalCase = await store.createCase(
    org,
    staff,
    '0000000-00.2026.8.13.0000',
    'Synthetic case',
  );
  expect(await store.listCases(other)).toHaveLength(0);
  await expect(
    store.approve(org, staff, legalCase.id, outsider),
  ).rejects.toThrow('JUDICIAL_ACCESS_DENIED');
  const grant = await store.approve(org, staff, legalCase.id, contact);
  await expect(
    store.request(other, staff, grant.id, randomUUID()),
  ).rejects.toThrow();
  const key = randomUUID();
  const query = await store.request(org, staff, grant.id, key);
  expect((await store.request(org, staff, grant.id, key)).id).toBe(query.id);
  await expect(
    store.request(org, staff, grant.id, randomUUID()),
  ).rejects.toThrow('QUERY_ALREADY_PENDING');
  const job = await store.claim();
  expect(job).not.toBeNull();
  expect(await store.renew(job!)).toBe(true);
  const snapshot: JudicialSnapshot = {
    caseId: legalCase.id,
    organizationId: org,
    tribunal: 'TJMG_1G',
    processNumber: legalCase.process_number,
    collectedAt: new Date().toISOString(),
    complete: true,
    movements: [],
    documents: [],
  };
  await store.complete(job!, snapshot);
  expect((await store.latest(org, legalCase.id)).comparison.baseline).toBe(
    true,
  );
  expect(await store.latest(other, legalCase.id)).toBeNull();
  await store.request(org, staff, grant.id, randomUUID());
  const next = await store.claim();
  await store.complete(next!, snapshot);
  expect((await store.latest(org, legalCase.id)).comparison.changed).toBe(
    false,
  );
  await store.request(org, staff, grant.id, randomUUID());
  const canceled = await store.claim();
  await store.revoke(org, staff, grant.id);
  await expect(store.complete(canceled!, snapshot)).rejects.toThrow(
    'JUDICIAL_ACCESS_DENIED',
  );
  await expect(
    store.request(org, staff, grant.id, randomUUID()),
  ).rejects.toThrow();
  const replacement = await store.approve(org, staff, legalCase.id, contact);
  await db.query('UPDATE "Contact" SET phone=$2 WHERE id=$1', [
    contact,
    '+5511999990001',
  ]);
  await expect(
    store.request(org, staff, replacement.id, randomUUID()),
  ).rejects.toThrow('JUDICIAL_ACCESS_DENIED');
}, 60000);

test('SQL: incomplete snapshots do not replace the baseline; stale lease cannot write', async () => {
  const legalCase = await store.createCase(
    org,
    staff,
    '0000001-00.2026.8.13.0000',
    'Second synthetic case',
  );
  const grant = await store.approve(org, staff, legalCase.id, contact);
  await store.request(org, staff, grant.id, randomUUID());
  const job = (await store.claim())!;
  const snapshot: JudicialSnapshot = {
    caseId: legalCase.id,
    organizationId: org,
    tribunal: 'TJMG_1G',
    processNumber: legalCase.process_number,
    collectedAt: new Date().toISOString(),
    complete: false,
    movements: [],
    documents: [],
  };
  await expect(store.complete(job, snapshot)).rejects.toThrow(
    'JUDICIAL_SNAPSHOT_INCOMPLETE',
  );
  expect(await store.latest(org, legalCase.id)).toBeNull();
  await db.query(
    "UPDATE judicial.queries SET lease_until=now()-interval '1 second' WHERE id=$1",
    [job.id],
  );
  expect(await store.renew(job)).toBe(false);
  const retry = (await store.claim())!;
  expect(retry.lease_token).not.toBe(job.lease_token);
  await expect(
    store.complete(job, { ...snapshot, complete: true }),
  ).rejects.toThrow('LEASE_LOST');
  await store.fail(retry, 'COLLECTION_FAILED', false);
});

const messaging = new JudicialMessagingStore(store);
let sequence = 10;
async function messagingScenario() {
  const n = sequence++;
  const id = randomUUID();
  const phone = `+55119999900${n}`;
  await db.query(
    'INSERT INTO "Contact"(id,"organizationId",phone,name,"updatedAt") VALUES($1,$2,$3,$4,now())',
    [id, org, phone, 'Messaging test'],
  );
  const record = await store.createCase(
    org,
    staff,
    `00000${n}-00.2026.8.13.0000`,
    'Messaging case',
  );
  const grant = await store.approve(org, staff, record.id, id);
  return {
    phone,
    grant,
    record,
    contact: id,
    inbound: {
      organizationId: org,
      instanceId: 'legal-instance',
      externalId: randomUUID(),
      phone,
      text: `CONSULTAR ${record.process_number}`,
    },
  };
}
async function finishQuery(record: { id: string; process_number: string }) {
  const job = (await store.claim())!;
  expect(job.case_id).toBe(record.id);
  await store.complete(job, {
    organizationId: org,
    caseId: record.id,
    processNumber: record.process_number,
    tribunal: 'TJMG_1G',
    collectedAt: new Date().toISOString(),
    complete: true,
    movements: [
      {
        occurredAt: '2026-09-10',
        description: 'Documento juntado',
        documentReference: null,
      },
    ],
    documents: [
      {
        id: 'synthetic-doc',
        title: 'Documento',
        text: 'PRIVATE BODY MUST NOT BE SENT',
      },
    ],
  });
}

test('WhatsApp SQL: receipt is idempotent, query and reply survive repository recreation, baseline then unchanged', async () => {
  const scenario = await messagingScenario();
  expect(await messaging.accept(scenario.inbound)).toEqual({ accepted: true });
  expect(await messaging.accept(scenario.inbound)).toEqual({ duplicate: true });
  const crm = await db.query(
    `SELECT
       (SELECT count(*)::int FROM "Lead" WHERE "organizationId"=$1 AND "contactId"=$2) AS leads,
       (SELECT count(*)::int FROM "Conversation" WHERE "organizationId"=$1 AND "contactId"=$2) AS conversations,
       (SELECT count(*)::int FROM "Message" m JOIN "Conversation" c ON c.id=m."conversationId" WHERE c."organizationId"=$1 AND c."contactId"=$2) AS messages,
       (SELECT "whatsappInstanceId" FROM "Conversation" WHERE "organizationId"=$1 AND "contactId"=$2) AS instance,
       (SELECT source FROM "Lead" WHERE "organizationId"=$1 AND "contactId"=$2) AS lead_source,
       (SELECT s.position FROM "Lead" l JOIN "PipelineStage" s ON s.id=l."pipelineStageId"
        WHERE l."organizationId"=$1 AND l."contactId"=$2) AS stage_position`,
    [org, scenario.contact],
  );
  // Roteiro de homologação, cenários 5 e 6: o lead nasce com origem WhatsApp
  // e o painel o mostra em Funil. A etapa já não é mais a primeira: pedir a
  // consulta do próprio processo move o lead para "Em atendimento" (posição
  // 1), que antes nunca acontecia — o lead ficava em "Novo contato" para
  // sempre, mesmo com processo consultado.
  // O evento `LeadCreated` é do Contábil: o fluxo jurídico não usa a outbox
  // contábil (guardrails 3.3), então não há evento equivalente aqui.
  expect(crm.rows[0]).toEqual({
    leads: 1,
    conversations: 1,
    messages: 1,
    instance: legalInstance,
    lead_source: 'WHATSAPP',
    stage_position: 1,
  });
  expect(await store.listQueries(org, scenario.record.id)).toHaveLength(1);
  let body = '';
  const send = async (input: { text: string }) => {
    body = input.text;
    return { providerMessageId: 'sent-1' };
  };
  expect(await messaging.dispatchOne(org, 'legal-instance', send)).toBe(false);
  await finishQuery(scenario.record);
  await new JudicialMessagingStore(store).dispatchOne(
    org,
    'legal-instance',
    send,
  );
  expect(body).toContain('primeira consulta que faço deste processo');
  expect(body).not.toContain('PRIVATE BODY');
  expect(
    await messaging.updateDeliveryStatus(
      org,
      'legal-instance',
      'sent-1',
      'DELIVERED',
    ),
  ).toEqual({ updated: true });
  expect(
    await messaging.updateDeliveryStatus(
      org,
      'legal-instance',
      'sent-1',
      'READ',
    ),
  ).toEqual({ updated: true });
  expect(
    await messaging.updateDeliveryStatus(
      org,
      'legal-instance',
      'sent-1',
      'DELIVERED',
    ),
  ).toEqual({ updated: false });
  expect((await messaging.listDeliveries(org))[0]?.status).toBe('READ');
  expect(await messaging.dispatchOne(org, 'legal-instance', send)).toBe(false);
  await messaging.accept({ ...scenario.inbound, externalId: randomUUID() });
  await finishQuery(scenario.record);
  await messaging.dispatchOne(org, 'legal-instance', send);
  expect(body).toContain('Nada mudou desde a última consulta');
  expect(await messaging.listDeliveries(other)).toHaveLength(0);
});

test('WhatsApp SQL: unauthorized number never queries or reveals a case; another instance cannot dispatch', async () => {
  const scenario = await messagingScenario();
  await messaging.accept({ ...scenario.inbound, phone: '+5511888880000' });
  expect(await store.listQueries(org, scenario.record.id)).toHaveLength(0);
  let body = '';
  expect(
    await messaging.dispatchOne(org, 'another-instance', async () => {
      throw new Error('must not send');
    }),
  ).toBe(false);
  await messaging.dispatchOne(org, 'legal-instance', async (input) => {
    body = input.text;
    return { providerMessageId: 'denied' };
  });
  // Número sem vínculo: a resposta diz que a equipe foi avisada, e avisa
  // mesmo — antes mandava o cliente procurar o escritório e não registrava
  // nada, deixando o "OK" seguinte cair de volta no menu.
  expect(body).toContain('Não encontrei nenhum processo vinculado');
  expect(body).not.toContain(scenario.record.process_number);
});

test('WhatsApp SQL: revoke after collection, phone changes and opt-out prevent result delivery', async () => {
  for (const action of ['revoke', 'phone', 'stop']) {
    const scenario = await messagingScenario();
    await messaging.accept(scenario.inbound);
    await finishQuery(scenario.record);
    if (action === 'revoke') await store.revoke(org, staff, scenario.grant.id);
    if (action === 'phone')
      await db.query('UPDATE "Contact" SET phone=$2 WHERE id=$1', [
        scenario.contact,
        '+55117777700' + sequence,
      ]);
    if (action === 'stop')
      await messaging.accept({
        ...scenario.inbound,
        externalId: randomUUID(),
        text: 'SAIR',
      });
    let calls = 0;
    await messaging.dispatchOne(org, 'legal-instance', async () => {
      calls++;
      return { providerMessageId: 'forbidden' };
    });
    expect(calls).toBe(0);
    if (action === 'stop')
      expect(
        await messaging.accept({
          ...scenario.inbound,
          externalId: randomUUID(),
        }),
      ).toEqual({ ignored: true });
  }
});

test('WhatsApp SQL: failed collection is not no-change, ambiguous sends are never automatically repeated', async () => {
  const scenario = await messagingScenario();
  await messaging.accept(scenario.inbound);
  await store.fail((await store.claim())!, 'COLLECTION_FAILED', false);
  let body = '',
    calls = 0;
  const send = async (input: { text: string }) => {
    body = input.text;
    calls++;
    throw new Error('timeout after provider accepted');
  };
  await messaging.dispatchOne(org, 'legal-instance', send);
  expect(body).toContain('não quer dizer que não houve novidade');
  await messaging.dispatchOne(org, 'legal-instance', send);
  expect(calls).toBe(1);
  const rows = await messaging.listDeliveries(org);
  expect(rows.some((row) => row.status === 'UNKNOWN')).toBe(true);
});

test('Meta SQL: missing approved template blocks delivery and alerts the team', async () => {
  const scenario = await messagingScenario();
  await messaging.accept(scenario.inbound);
  await finishQuery(scenario.record);
  await messaging.dispatchOne(org, 'legal-instance', async () => {
    throw new Error('JUDICIAL_META_TEMPLATE_NOT_APPROVED');
  });
  const deliveries = await messaging.listDeliveries(org);
  expect(deliveries[0]).toMatchObject({
    status: 'BLOCKED',
    failure_code: 'JUDICIAL_META_TEMPLATE_NOT_APPROVED',
  });
  const notifications = await db.query<{ total: number }>(
    `SELECT count(*)::int total FROM "Notification"
     WHERE "organizationId"=$1 AND type='JUDICIAL_WHATSAPP_TEMPLATE_REQUIRED'`,
    [org],
  );
  expect(notifications.rows[0].total).toBeGreaterThan(0);
});

test('WhatsApp SQL: provider rejection stays UNKNOWN and records only the provider code', async () => {
  const scenario = await messagingScenario();
  await messaging.accept(scenario.inbound);
  await finishQuery(scenario.record);
  const rejection = Object.assign(new Error('META_100'), { code: 'META_100' });
  const delivery = async () =>
    (
      await db.query<{ status: string; failure_code: string | null }>(
        'SELECT status,failure_code FROM judicial.deliveries WHERE organization_id=$1 AND phone=$2',
        [org, scenario.phone],
      )
    ).rows[0];
  for (let i = 0; i < 10 && (await delivery()).status === 'PENDING'; i++)
    await messaging.dispatchOne(org, 'legal-instance', async () => {
      throw rejection;
    });
  expect(await delivery()).toEqual({
    status: 'UNKNOWN',
    failure_code: 'META_100',
  });
});

test('WhatsApp SQL: greeting gets the office menu; team request notifies once and silences the menu', async () => {
  const scenario = await messagingScenario();
  const receive = (text: string, selectionId?: string) =>
    messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text,
      selectionId,
    });
  const deliveries = async () =>
    (
      await db.query<{
        message: string | null;
        interactive: { options: { id: string }[] } | null;
      }>(
        'SELECT message,interactive FROM judicial.deliveries WHERE organization_id=$1 AND phone=$2 ORDER BY created_at',
        [org, scenario.phone],
      )
    ).rows;
  expect(await receive('Olá')).toEqual({ accepted: true });
  const [menu] = await deliveries();
  expect(menu!.message).toContain('Synthetic office');
  expect(menu!.interactive!.options.map((option) => option.id)).toEqual([
    'judicial:query',
    'judicial:team',
  ]);
  expect(await receive('Falar com a equipe', 'judicial:team')).toEqual({
    accepted: true,
  });
  expect(await receive('Falar com a equipe', 'judicial:team')).toEqual({
    accepted: true,
  });
  const conversation = (
    await db.query<{ id: string; reason: string | null }>(
      'SELECT id,"humanRequestReason" AS reason FROM "Conversation" WHERE "organizationId"=$1 AND "contactId"=$2',
      [org, scenario.contact],
    )
  ).rows[0]!;
  expect(conversation.reason).toBe('JUDICIAL_TEAM_REQUESTED');
  const notified = await db.query<{ total: number }>(
    `SELECT count(*)::int total FROM "Notification" WHERE type='JUDICIAL_TEAM_REQUESTED' AND "entityId"=$1`,
    [conversation.id],
  );
  expect(notified.rows[0]!.total).toBe(1);
  expect(await receive('Ainda aguardo retorno')).toEqual({
    accepted: true,
    awaitingTeam: true,
  });
  const rows = await deliveries();
  expect(rows).toHaveLength(3);
  expect(
    rows
      .slice(1)
      .every(
        (row) => row.interactive === null && row.message?.includes('equipe'),
      ),
  ).toBe(true);
  await db.query(
    "UPDATE judicial.deliveries SET status='CANCELED' WHERE organization_id=$1 AND phone=$2 AND status='PENDING'",
    [org, scenario.phone],
  );
});

test('WhatsApp SQL: "Consultar processo" button starts the same authorized query as CONSULTAR', async () => {
  const scenario = await messagingScenario();
  expect(
    await messaging.accept({
      ...scenario.inbound,
      text: 'Consultar processo',
      selectionId: 'judicial:query',
    }),
  ).toEqual({ accepted: true });
  expect(await store.listQueries(org, scenario.record.id)).toHaveLength(1);
  await finishQuery(scenario.record);
  await db.query(
    "UPDATE judicial.deliveries SET status='CANCELED' WHERE organization_id=$1 AND phone=$2 AND status='PENDING'",
    [org, scenario.phone],
  );
});

test('WhatsApp SQL: in-progress query and sender limit do not duplicate browser work', async () => {
  const scenario = await messagingScenario();
  await messaging.accept(scenario.inbound);
  await messaging.accept({ ...scenario.inbound, externalId: randomUUID() });
  expect(await store.listQueries(org, scenario.record.id)).toHaveLength(1);
  let body = '';
  await messaging.dispatchOne(org, 'legal-instance', async (input) => {
    body = input.text;
    return { providerMessageId: 'busy' };
  });
  expect(body).toContain('em andamento');
  for (let i = 0; i < 3; i++)
    await messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text: 'SAIR',
    });
  // SAIR remains effective even when the normal sender limit is reached.
  expect(
    await messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text: 'SAIR',
    }),
  ).toEqual({ stopped: true });
  await store.claim(); // revalidates opt-out and cancels pending collection
});

test('WhatsApp SQL: sixth receipt is limited; crashed send becomes UNKNOWN without re-sending', async () => {
  const scenario = await messagingScenario();
  for (let i = 0; i < 5; i++)
    await messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text: 'ajuda',
    });
  // A sexta digitada é barrada, mas agora com um aviso em vez de silêncio
  // (achado 10 da homologação).
  expect(
    await messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text: 'ajuda',
    }),
  ).toEqual({ limited: true, notified: true });
  await db.query(
    "UPDATE judicial.deliveries SET status='SENDING',started_at=now()-interval '3 minutes' WHERE phone=$1",
    [scenario.phone],
  );
  let calls = 0;
  await messaging.dispatchOne(org, 'legal-instance', async () => {
    calls++;
    return { providerMessageId: 'never' };
  });
  expect(calls).toBe(0);
  const rows = await db.query(
    'SELECT status FROM judicial.deliveries WHERE phone=$1',
    [scenario.phone],
  );
  // Cinco respostas mais o aviso do limite: o sexto toque deixou de ser
  // descartado em silêncio.
  expect(rows.rows).toHaveLength(6);
  expect(
    rows.rows.every(
      (r: unknown) => (r as { status: string }).status === 'UNKNOWN',
    ),
  ).toBe(true);
});

test('WhatsApp SQL: bot replies are recorded in the panel conversation and follow Meta statuses', async () => {
  const scenario = await messagingScenario();
  const outbound = async () =>
    (
      await db.query<{
        type: string;
        status: string;
        content: string | null;
        provider: string | null;
        failure: string | null;
        payload: { options: { id: string }[] } | null;
      }>(
        `SELECT m.type,m.status,m.content,m."providerMessageId" AS provider,
                m."failureCode" AS failure,m."rawPayload" AS payload
           FROM "Message" m JOIN "Conversation" v ON v.id=m."conversationId"
          WHERE v."organizationId"=$1 AND v."contactId"=$2 AND m.direction='OUTBOUND'
          ORDER BY m."createdAt"`,
        [org, scenario.contact],
      )
    ).rows;
  const dispatchAll = async (
    send: Parameters<typeof messaging.dispatchOne>[2],
  ) => {
    for (let i = 0; i < 10; i++) {
      const pending = await db.query<{ total: number }>(
        `SELECT count(*)::int total FROM judicial.deliveries WHERE organization_id=$1 AND phone=$2 AND status='PENDING'`,
        [org, scenario.phone],
      );
      if (!pending.rows[0]!.total) return;
      await messaging.dispatchOne(org, 'legal-instance', send);
    }
  };
  await messaging.accept({ ...scenario.inbound, text: 'Olá' });
  await dispatchAll(async () => ({
    providerMessageId: `menu-${randomUUID()}`,
  }));
  const [menu] = await outbound();
  expect(menu).toMatchObject({
    type: 'INTERACTIVE',
    status: 'SENT',
    failure: null,
  });
  expect(menu!.content).toContain('Como podemos ajudar');
  expect(menu!.payload!.options.map((option) => option.id)).toEqual([
    'judicial:query',
    'judicial:team',
  ]);
  await messaging.updateDeliveryStatus(
    org,
    'legal-instance',
    menu!.provider!,
    'READ',
  );
  expect((await outbound())[0]!.status).toBe('READ');

  // A Meta aceita a mensagem e só depois avisa que não entregou, com o
  // motivo junto. Sem guardar o código, o painel mostra "Falha no envio" e
  // nada mais — e número inexistente, janela vencida e conta bloqueada
  // pedem ações diferentes. Achado da homologação, cenário 16.
  await messaging.updateDeliveryStatus(
    org,
    'legal-instance',
    menu!.provider!,
    'FAILED',
    'META_131026',
  );
  expect((await outbound())[0]).toMatchObject({
    status: 'FAILED',
    failure: 'META_131026',
  });
  const entregue = await db.query<{ status: string; failure: string | null }>(
    `SELECT status, failure_code AS failure FROM judicial.deliveries
      WHERE organization_id=$1 AND provider_message_id=$2`,
    [org, menu!.provider!],
  );
  expect(entregue.rows[0]).toEqual({
    status: 'FAILED',
    failure: 'META_131026',
  });

  await messaging.accept({
    ...scenario.inbound,
    externalId: randomUUID(),
    text: 'Falar com a equipe',
    selectionId: 'judicial:team',
  });
  await dispatchAll(async () => {
    throw Object.assign(new Error('META_131047'), { code: 'META_131047' });
  });
  const rows = await outbound();
  expect(rows).toHaveLength(2);
  expect(rows[1]).toMatchObject({
    type: 'TEXT',
    status: 'FAILED',
    provider: null,
    failure: 'META_131047',
  });
});

const businessHours = {
  monday: ['08:00', '18:00'],
  tuesday: ['08:00', '18:00'],
  wednesday: ['08:00', '18:00'],
  thursday: ['08:00', '18:00'],
  friday: ['08:00', '18:00'],
};
// O catálogo vale por organização e os testes compartilham a mesma; cada
// cenário começa do zero para o menu refletir só o que ele cadastrou.
async function clearCatalog() {
  await db.query(
    `UPDATE "Service" SET "isActive"=false,"updatedAt"=now() WHERE "organizationId"=$1`,
    [org],
  );
}
async function catalogService(isActive = true) {
  const id = randomUUID();
  await db.query(
    `UPDATE "Organization" SET timezone='America/Sao_Paulo',"businessHours"=$2::jsonb,"updatedAt"=now() WHERE id=$1`,
    [org, JSON.stringify(businessHours)],
  );
  await db.query(
    `INSERT INTO "Service"(id,"organizationId",name,description,"processType","requiresMeeting",
       "meetingDurationMinutes","meetingLeadTimeHours","isActive","createdAt","updatedAt")
     VALUES($1,$2,$3,'Primeira conversa','GENERAL',true,45,2,$4,now(),now())`,
    // Nome é único por organização; cada chamada cadastra o seu.
    [id, org, `Consultoria ${id.slice(0, 8)}`, isActive],
  );
  return id;
}
async function countDeliveries(phone: string) {
  return (
    await db.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM judicial.deliveries WHERE organization_id=$1 AND phone=$2',
      [org, phone],
    )
  ).rows[0]!.total;
}
async function lastDelivery(phone: string) {
  return (
    await db.query<{
      message: string | null;
      interactive: { options: { id: string }[] } | null;
    }>(
      'SELECT message,interactive FROM judicial.deliveries WHERE organization_id=$1 AND phone=$2 ORDER BY created_at DESC LIMIT 1',
      [org, phone],
    )
  ).rows[0]!;
}

test('WhatsApp SQL: catálogo ativo agenda a consultoria na agenda do escritório', async () => {
  const scenario = await messagingScenario();
  await clearCatalog();
  const serviceId = await catalogService();
  const receive = (text: string, selectionId?: string) =>
    messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text,
      selectionId,
    });

  expect(await receive('Olá')).toEqual({ accepted: true });
  expect(
    (await lastDelivery(scenario.phone)).interactive!.options.map((o) => o.id),
  ).toEqual(['judicial:query', 'judicial:schedule', 'judicial:team']);

  await receive('Agendar consultoria', 'judicial:schedule');
  expect((await lastDelivery(scenario.phone)).interactive!.options[0]!.id).toBe(
    `judicial:service:${serviceId}`,
  );

  await receive('', `judicial:service:${serviceId}`);
  const slots = (await lastDelivery(scenario.phone)).interactive!;
  expect(slots.options.length).toBeGreaterThan(0);
  const chosen = slots.options[0]!.id;

  await receive('', chosen);
  const confirmation = await lastDelivery(scenario.phone);
  expect(confirmation.message).toContain('Agendamento confirmado');
  const appointment = (
    await db.query<{
      status: string;
      serviceId: string;
      leadId: string;
      timezone: string;
      startsAt: Date;
    }>(
      `SELECT status,"serviceId","leadId",timezone,"startsAt" FROM "Appointment"
       WHERE "organizationId"=$1 AND "contactId"=$2`,
      [org, scenario.contact],
    )
  ).rows;
  expect(appointment).toHaveLength(1);
  expect(appointment[0]).toMatchObject({
    status: 'SCHEDULED',
    serviceId,
    timezone: 'America/Sao_Paulo',
  });
  // O horário gravado é exatamente o que a opção carregava.
  expect(Math.floor(new Date(appointment[0]!.startsAt).getTime() / 1000)).toBe(
    Number(chosen.split(':').at(-1)),
  );
  const context = (
    await db.query<{
      automationState: string;
      leadService: string | null;
      notified: number;
    }>(
      `SELECT v."automationState",l."serviceId" AS "leadService",
        (SELECT count(*)::int FROM "Notification" n
          WHERE n.type='JUDICIAL_APPOINTMENT_SCHEDULED' AND n."organizationId"=$1) AS notified
       FROM "Conversation" v JOIN "Lead" l ON l.id=v."leadId"
       WHERE v."organizationId"=$1 AND v."contactId"=$2`,
      [org, scenario.contact],
    )
  ).rows[0]!;
  expect(context.automationState).toBe('MEETING_SCHEDULED');
  expect(context.leadService).toBe(serviceId);
  expect(context.notified).toBeGreaterThan(0);

  // A mesma conversa não marca um segundo horário sozinha.
  await receive('', chosen);
  expect((await lastDelivery(scenario.phone)).message).toContain(
    'já tem um horário marcado',
  );

  // E quem já tem horário ouve isso ao pedir "Agendar consultoria", em vez de
  // percorrer serviços e horários para receber a mesma resposta no fim
  // (achado 5 da homologação). O limite de cinco recebimentos por minuto já
  // foi atingido acima: sem envelhecer os recebimentos, esta mensagem seria
  // descartada e a asserção leria a entrega anterior, passando por engano.
  const envelhecer = () =>
    db.query(
      `UPDATE judicial.inbound SET created_at=now()-interval '2 minutes'
        WHERE organization_id=$1 AND phone=$2`,
      [org, scenario.phone],
    );
  await envelhecer();
  const entregasAntes = await countDeliveries(scenario.phone);
  expect(
    await receive('Agendar consultoria', 'judicial:schedule'),
  ).not.toMatchObject({ limited: true });
  expect(await countDeliveries(scenario.phone)).toBe(entregasAntes + 1);
  const reagendar = await lastDelivery(scenario.phone);
  expect(reagendar.message).toContain('já tem um horário marcado');
  expect(reagendar.interactive).toBeNull();

  // E tocar num serviço de uma lista antiga também para aqui, em vez de
  // oferecer horários que a marcação recusaria no fim.
  await envelhecer();
  await receive('', `judicial:service:${serviceId}`);
  const servicoVelho = await lastDelivery(scenario.phone);
  expect(servicoVelho.message).toContain('já tem um horário marcado');
  expect(servicoVelho.interactive).toBeNull();
  expect(
    (
      await db.query(
        `SELECT 1 FROM "Appointment" WHERE "organizationId"=$1 AND "contactId"=$2`,
        [org, scenario.contact],
      )
    ).rows,
  ).toHaveLength(1);

  // REMARCAR oferece os horários livres e move a reunião que já existe, em
  // vez de criar outra (entrega 029).
  await envelhecer();
  await receive('REMARCAR');
  const oferta = await lastDelivery(scenario.phone);
  expect(oferta.message).toContain('Escolha o novo horário');
  const opcoes = oferta.interactive!.options;
  expect(opcoes.length).toBeGreaterThan(0);
  const reuniaoId = (
    await db.query<{ id: string }>(
      `SELECT id FROM "Appointment" WHERE "organizationId"=$1 AND "contactId"=$2`,
      [org, scenario.contact],
    )
  ).rows[0]!.id;
  for (const opcao of opcoes)
    expect(opcao.id.startsWith(`judicial:reslot:${reuniaoId}:`)).toBe(true);
  // O horário atual não é reoferecido: está ocupado pela própria reunião.
  expect(opcoes.map((o) => o.id.split(':').at(-1))).not.toContain(
    String(Math.floor(new Date(appointment[0]!.startsAt).getTime() / 1000)),
  );

  await envelhecer();
  await receive('', opcoes[0]!.id);
  // O texto precisa dizer que remarcou: repetir "Agendamento confirmado" faz
  // o cliente achar que criou uma segunda reunião (achado 9).
  const remarcada = (await lastDelivery(scenario.phone)).message;
  expect(remarcada).toContain('Reunião remarcada');
  expect(remarcada).toContain('Novo horário');
  expect(remarcada).not.toContain('Agendamento confirmado');
  const depoisDeRemarcar = (
    await db.query<{ total: number; startsAt: Date }>(
      `SELECT count(*)::int AS total, min("startsAt") AS "startsAt" FROM "Appointment"
        WHERE "organizationId"=$1 AND "contactId"=$2 AND status='SCHEDULED'`,
      [org, scenario.contact],
    )
  ).rows[0]!;
  // Uma reunião, movida — não duas.
  expect(depoisDeRemarcar.total).toBe(1);
  expect(Math.floor(new Date(depoisDeRemarcar.startsAt).getTime() / 1000)).toBe(
    Number(opcoes[0]!.id.split(':').at(-1)),
  );

  // CANCELAR desmarca e libera o horário; CANCELAR MENSAGENS continua sendo
  // opt-out, e é a ordem das regras no parser que separa as duas.
  await envelhecer();
  await receive('CANCELAR');
  expect((await lastDelivery(scenario.phone)).message).toContain(
    'foi cancelada',
  );
  const encerradas = (
    await db.query<{ status: string; motivo: string | null }>(
      `SELECT status,"cancellationReason" AS motivo FROM "Appointment"
        WHERE "organizationId"=$1 AND "contactId"=$2`,
      [org, scenario.contact],
    )
  ).rows;
  expect(encerradas).toHaveLength(1);
  expect(encerradas[0]!.status).toBe('CANCELED');
  expect(encerradas[0]!.motivo).toContain('cliente');

  // Sem reunião viva, os dois comandos dizem isso em vez de falhar calados.
  await envelhecer();
  await receive('CANCELAR');
  expect((await lastDelivery(scenario.phone)).message).toContain(
    'não tem reunião marcada',
  );

  await db.query(
    "UPDATE judicial.deliveries SET status='CANCELED' WHERE organization_id=$1 AND phone=$2 AND status='PENDING'",
    [org, scenario.phone],
  );
});

test('WhatsApp SQL: sem catálogo ativo não há agendamento, e horário vencido não vira reunião', async () => {
  const scenario = await messagingScenario();
  await clearCatalog();
  const serviceId = await catalogService(false);
  const receive = (text: string, selectionId?: string) =>
    messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text,
      selectionId,
    });

  await receive('Olá');
  expect(
    (await lastDelivery(scenario.phone)).interactive!.options.map((o) => o.id),
  ).toEqual(['judicial:query', 'judicial:team']);

  await receive('Agendar', 'judicial:schedule');
  expect((await lastDelivery(scenario.phone)).message).toContain(
    'não há atendimentos disponíveis',
  );

  // Serviço inativo escolhido por um menu antigo continua sem agendar.
  await receive('', `judicial:service:${serviceId}`);
  expect((await lastDelivery(scenario.phone)).message).toContain(
    'não há atendimentos disponíveis',
  );

  const active = await catalogService();
  const past = Math.floor((Date.now() - 24 * 60 * 60 * 1_000) / 1_000);
  await receive('', `judicial:slot:${active}:${past}`);
  expect((await lastDelivery(scenario.phone)).message).toContain(
    'Não encontrei horários livres',
  );
  expect(
    (
      await db.query(
        `SELECT 1 FROM "Appointment" WHERE "organizationId"=$1 AND "contactId"=$2`,
        [org, scenario.contact],
      )
    ).rows,
  ).toHaveLength(0);
  await db.query(
    "UPDATE judicial.deliveries SET status='CANCELED' WHERE organization_id=$1 AND phone=$2 AND status='PENDING'",
    [org, scenario.phone],
  );
});

test('Prévia do catálogo mostra o mesmo menu do cliente e não grava nada', async () => {
  await clearCatalog();
  const serviceId = await catalogService();
  const before = await db.query<{ total: number }>(
    'SELECT count(*)::int AS total FROM judicial.inbound WHERE organization_id=$1',
    [org],
  );

  const preview = await messaging.preview(org);
  expect(preview.scheduling).toBe(true);
  expect(preview.menu.map((option) => option.id)).toEqual([
    'judicial:query',
    'judicial:schedule',
    'judicial:team',
  ]);
  expect(preview.greeting).toContain('Synthetic office');
  expect(preview.services[0]!.id).toBe(`judicial:service:${serviceId}`);
  expect(preview.slots[0]!.serviceId).toBe(serviceId);
  expect(preview.slots[0]!.options.length).toBeGreaterThan(0);
  // Três por dia: a lista cobre dias diferentes.
  expect(
    new Set(
      preview.slots[0]!.options.map((option) => option.id.split(':').at(-1)),
    ).size,
  ).toBe(preview.slots[0]!.options.length);

  // Sem catálogo ativo, a prévia mostra o menu curto — igual ao do cliente.
  await clearCatalog();
  const semCatalogo = await messaging.preview(org);
  expect(semCatalogo.scheduling).toBe(false);
  expect(semCatalogo.menu.map((option) => option.id)).toEqual([
    'judicial:query',
    'judicial:team',
  ]);
  expect(semCatalogo.services).toEqual([]);

  const after = await db.query<{ total: number }>(
    'SELECT count(*)::int AS total FROM judicial.inbound WHERE organization_id=$1',
    [org],
  );
  expect(after.rows[0]!.total).toBe(before.rows[0]!.total);
});

// Regressão: a Meta entrega o celular brasileiro sem o nono dígito. O
// escritório cadastra o cliente com o número completo e aprova o vínculo
// nesse cadastro — se o recebimento não reconhecer que é a mesma linha, abre
// um segundo contato e a consulta volta "não autorizada" (ver phone.ts).
test('WhatsApp SQL: número sem o nono dígito usa o cadastro do escritório e não duplica contato', async () => {
  const registered = '+5531999995500';
  const asMetaSends = '+553199995500';
  const contactId = randomUUID();
  await db.query(
    'INSERT INTO "Contact"(id,"organizationId",phone,name,"updatedAt") VALUES($1,$2,$3,$4,now())',
    [contactId, org, registered, 'Cliente do painel'],
  );
  const record = await store.createCase(
    org,
    staff,
    '0000900-00.2026.8.13.0000',
    'Caso nono dígito',
  );
  await store.approve(org, staff, record.id, contactId);

  expect(
    await messaging.accept({
      organizationId: org,
      instanceId: 'legal-instance',
      externalId: randomUUID(),
      phone: asMetaSends,
      text: `CONSULTAR ${record.process_number}`,
    }),
  ).toEqual({ accepted: true });

  expect(await store.listQueries(org, record.id)).toHaveLength(1);
  const contacts = await db.query(
    'SELECT id FROM "Contact" WHERE "organizationId"=$1 AND phone=ANY($2::text[])',
    [org, [registered, asMetaSends]],
  );
  expect(contacts.rows).toEqual([{ id: contactId }]);
  // A resposta continua indo para o número que falou, não para o cadastrado.
  const delivery = await db.query<{ phone: string; query_id: string | null }>(
    'SELECT phone,query_id FROM judicial.deliveries WHERE organization_id=$1 ORDER BY created_at DESC LIMIT 1',
    [org],
  );
  expect(delivery.rows[0]!.phone).toBe(asMetaSends);
  expect(delivery.rows[0]!.query_id).not.toBeNull();
});

// Regressão: número CNJ repetido respondia a mesma frase de "consulta já
// existente", escondendo que o processo já está cadastrado e que só falta
// autorizar o contato na tela do processo.
test('SQL: processo repetido é conflito próprio, distinto de consulta pendente', async () => {
  const number = '0000901-00.2026.8.13.0000';
  await store.createCase(org, staff, number, 'Primeiro cadastro');
  await expect(
    store.createCase(org, staff, number, 'Tentativa repetida'),
  ).rejects.toThrow('JUDICIAL_CASE_ALREADY_REGISTERED');
  await expect(
    store.createCaseWithGrant(
      org,
      staff,
      number,
      'Tentativa repetida pelo lead',
      contact,
    ),
  ).rejects.toThrow('JUDICIAL_CASE_ALREADY_REGISTERED');
});

// Reprocessamento pelo painel: sem isto uma consulta que falhou só voltava
// com um clique novo em "Consultar", criando outra linha no histórico.
test('SQL: consulta que falhou volta à fila sem duplicar solicitação', async () => {
  // claim() é global: limpa o que testes anteriores deixaram na fila para
  // que o job reivindicado aqui seja o deste cenário.
  await db.query(
    "UPDATE judicial.queries SET status='CANCELED' WHERE status IN ('PENDING','PROCESSING')",
  );
  const scenario = await messagingScenario();
  const key = randomUUID();
  const query = await store.request(org, staff, scenario.grant.id, key);
  const job = (await store.claim())!;
  expect(job.case_id).toBe(scenario.record.id);
  await store.fail(job, 'COLLECTION_FAILED', false);
  expect((await store.listQueries(org, scenario.record.id))[0]).toMatchObject({
    status: 'FAILED',
    error_code: 'COLLECTION_FAILED',
  });
  await expect(store.retryQuery(org, staff, randomUUID())).rejects.toThrow(
    'QUERY_NOT_FOUND',
  );
  await expect(store.retryQuery(other, staff, query.id)).rejects.toThrow(
    'QUERY_NOT_FOUND',
  );
  const requeued = await store.retryQuery(org, staff, query.id);
  expect(requeued).toMatchObject({
    id: query.id,
    status: 'PENDING',
    attempts: 0,
    error_code: null,
  });
  // Mesma linha: o histórico não ganha uma consulta órfã e a chave
  // idempotente original continua devolvendo esta consulta.
  expect(await store.listQueries(org, scenario.record.id)).toHaveLength(1);
  expect((await store.request(org, staff, scenario.grant.id, key)).id).toBe(
    query.id,
  );
  await expect(store.retryQuery(org, staff, query.id)).rejects.toThrow(
    'QUERY_NOT_RETRYABLE',
  );
  await finishQuery(scenario.record);
  await expect(store.retryQuery(org, staff, query.id)).rejects.toThrow(
    'QUERY_NOT_RETRYABLE',
  );
  expect(
    (
      await db.query('SELECT 1 FROM judicial.audit WHERE action=$1', [
        'QUERY_RETRIED',
      ])
    ).rows,
  ).toHaveLength(1);
});

test('SQL: reprocessar respeita consulta em andamento e acesso revogado', async () => {
  // claim() é global: limpa o que testes anteriores deixaram na fila para
  // que o job reivindicado aqui seja o deste cenário.
  await db.query(
    "UPDATE judicial.queries SET status='CANCELED' WHERE status IN ('PENDING','PROCESSING')",
  );
  const scenario = await messagingScenario();
  const failed = await store.request(
    org,
    staff,
    scenario.grant.id,
    randomUUID(),
  );
  const job = (await store.claim())!;
  expect(job.case_id).toBe(scenario.record.id);
  await store.fail(job, 'COLLECTION_FAILED', false);
  await store.request(org, staff, scenario.grant.id, randomUUID());
  await expect(store.retryQuery(org, staff, failed.id)).rejects.toThrow(
    'QUERY_ALREADY_PENDING',
  );
  await finishQuery(scenario.record);
  await store.revoke(org, staff, scenario.grant.id);
  await expect(store.retryQuery(org, staff, failed.id)).rejects.toThrow(
    'JUDICIAL_ACCESS_DENIED',
  );
});

async function dispatchDelivery(
  id: string,
  send: Parameters<typeof messaging.dispatchOne>[2],
) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await messaging.dispatchOne(org, 'legal-instance', send);
    const row = (await messaging.listDeliveries(org)).find((d) => d.id === id);
    if (row && row.status !== 'PENDING') return row;
  }
  throw new Error('entrega não despachada');
}

test('SQL: mensagem bloqueada volta à fila; envio incerto exige confirmação', async () => {
  // claim() é global: limpa o que testes anteriores deixaram na fila para
  // que o job reivindicado aqui seja o deste cenário.
  await db.query(
    "UPDATE judicial.queries SET status='CANCELED' WHERE status IN ('PENDING','PROCESSING')",
  );
  const scenario = await messagingScenario();
  await messaging.accept(scenario.inbound);
  await finishQuery(scenario.record);
  const delivery = (await messaging.listDeliveries(org))[0]!;
  const blocked = await dispatchDelivery(delivery.id, async () => {
    throw new Error('JUDICIAL_META_TEMPLATE_REQUIRED');
  });
  expect(blocked).toMatchObject({
    status: 'BLOCKED',
    failure_code: 'JUDICIAL_META_TEMPLATE_REQUIRED',
  });
  await expect(
    messaging.retryDelivery(other, staff, delivery.id),
  ).rejects.toThrow('DELIVERY_NOT_FOUND');
  expect(await messaging.retryDelivery(org, staff, delivery.id)).toEqual({
    requeued: true,
    kind: 'REPLY',
  });
  // Envio incerto não é repetido nem por um segundo clique sem confirmação.
  const uncertain = await dispatchDelivery(delivery.id, async () => {
    throw new Error('timeout');
  });
  expect(uncertain.status).toBe('UNKNOWN');
  await expect(
    messaging.retryDelivery(org, staff, delivery.id),
  ).rejects.toThrow('DELIVERY_UNCERTAIN_NOT_CONFIRMED');
  await messaging.retryDelivery(org, staff, delivery.id, {
    confirmUncertain: true,
  });
  let sent = '';
  const accepted = await dispatchDelivery(delivery.id, async (input) => {
    sent = input.text;
    return { providerMessageId: 'resent-1' };
  });
  expect(accepted.status).toBe('ACCEPTED');
  expect(sent).toContain('primeira consulta que faço deste processo');
  await expect(
    messaging.retryDelivery(org, staff, delivery.id, {
      confirmUncertain: true,
    }),
  ).rejects.toThrow('DELIVERY_NOT_RETRYABLE');
  // Uma mensagem só na conversa do painel, com o resultado do reenvio.
  const messages = await db.query(
    'SELECT status,"providerMessageId","failureCode" FROM "Message" WHERE "organizationId"=$1 AND "clientMessageId"=$2',
    [org, delivery.id],
  );
  expect(messages.rows).toEqual([
    { status: 'SENT', providerMessageId: 'resent-1', failureCode: null },
  ]);
});

test('SQL: cliente sem WhatsApp consulta pelo vínculo por CPF/RG e ganha o número depois', async () => {
  await db.query(
    "UPDATE judicial.queries SET status='CANCELED' WHERE status IN ('PENDING','PROCESSING')",
  );
  const client = {
    name: 'Cliente Sem WhatsApp',
    documentType: 'CPF' as const,
    document: '52998224725',
  };
  const { case: record, grant } = await store.createCaseWithClientDocument(
    org,
    staff,
    '7000001-00.2026.8.13.0000',
    'Processo sem WhatsApp',
    client,
  );
  expect(grant).toMatchObject({
    contact_id: null,
    verified_phone: null,
    client_document_type: 'CPF',
    client_document: '52998224725',
  });
  expect(
    (await store.listCases(org)).find((c) => c.id === record.id)?.client_names,
  ).toBe('Cliente Sem WhatsApp');
  // Mesmo documento duas vezes no processo: conflito próprio.
  await expect(
    store.approveClientDocument(org, staff, record.id, client),
  ).rejects.toThrow('JUDICIAL_CLIENT_ALREADY_AUTHORIZED');
  await expect(
    store.approveClientDocument(other, staff, record.id, client),
  ).rejects.toThrow('JUDICIAL_CASE_NOT_FOUND');
  // Banco recusa vínculo sem telefone e sem documento, e CPF fora do formato.
  await expect(
    db.query(
      'INSERT INTO judicial.grants(id,organization_id,case_id,approved_by,client_name) VALUES($1,$2,$3,$4,$5)',
      [randomUUID(), org, record.id, staff, 'Sem nada'],
    ),
  ).rejects.toThrow();
  await expect(
    db.query(
      "INSERT INTO judicial.grants(id,organization_id,case_id,approved_by,client_name,client_document_type,client_document) VALUES($1,$2,$3,$4,$5,'CPF','123')",
      [randomUUID(), org, record.id, staff, 'CPF curto'],
    ),
  ).rejects.toThrow();

  // Consulta: pedido, execução e conclusão aceitam o vínculo sem telefone.
  await store.request(org, staff, grant.id, randomUUID());
  const job = await store.claim();
  expect(job).toMatchObject({ case_id: record.id, grant_id: grant.id });
  await store.fail(job!, 'COLLECTION_FAILED', false);
  await store.retryQuery(
    org,
    staff,
    (await store.listQueries(org, record.id))[0]!.id,
  );
  await finishQuery(record);
  expect((await store.latest(org, record.id))?.comparison.baseline).toBe(true);
  // Nenhuma mensagem nasce de consulta do painel.
  const deliveries = await db.query(
    'SELECT 1 FROM judicial.deliveries WHERE grant_id=$1',
    [grant.id],
  );
  expect(deliveries.rows).toEqual([]);

  // O cliente passa a ter WhatsApp: o vínculo por documento é revogado e o
  // novo leva o mesmo CPF. A tela só vê o vínculo em vigor.
  const phoneContact = randomUUID();
  await db.query(
    'INSERT INTO "Contact"(id,"organizationId",phone,name,"updatedAt") VALUES($1,$2,$3,$4,now())',
    [phoneContact, org, '+5531988887777', 'Cliente Sem WhatsApp'],
  );
  const replaced = await store.replaceGrant(org, staff, grant.id, phoneContact);
  expect(replaced).toMatchObject({
    contact_id: phoneContact,
    verified_phone: '+5531988887777',
    client_document_type: 'CPF',
    client_document: '52998224725',
  });
  expect(await store.listGrants(org, record.id)).toEqual([
    expect.objectContaining({
      id: replaced.id,
      name: 'Cliente Sem WhatsApp',
      verified_phone: '+5531988887777',
    }),
  ]);
  const history = await db.query<{ revoked_at: string | null }>(
    'SELECT revoked_at FROM judicial.grants WHERE id=$1',
    [grant.id],
  );
  expect(history.rows[0]!.revoked_at).not.toBeNull();
  // Revogado some da tela, mas continua no banco e na auditoria.
  await store.revoke(org, staff, replaced.id);
  expect(await store.listGrants(org, record.id)).toEqual([]);
  const audit = await db.query(
    "SELECT 1 FROM judicial.audit WHERE action='GRANT_REVOKED' AND entity_id=ANY($1::uuid[])",
    [[grant.id, replaced.id]],
  );
  expect(audit.rows).toHaveLength(2);
});

test('SQL: mensagem não entregue vira alerta com link para o processo', async () => {
  await db.query(
    "UPDATE judicial.queries SET status='CANCELED' WHERE status IN ('PENDING','PROCESSING')",
  );
  const scenario = await messagingScenario();
  await store.assignLawyer(org, staff, scenario.record.id, staff);
  await messaging.accept(scenario.inbound);
  await finishQuery(scenario.record);
  const delivery = (await messaging.listDeliveries(org))[0]!;
  await dispatchDelivery(delivery.id, async () => ({
    providerMessageId: 'failed-later-1',
  }));
  const alerts = async () =>
    (
      await db.query<{
        userId: string;
        entityType: string;
        entityId: string;
        title: string;
      }>(
        `SELECT "userId","entityType","entityId",title FROM "Notification"
         WHERE "organizationId"=$1 AND type='JUDICIAL_DELIVERY_NOT_DELIVERED' AND "entityId"=$2`,
        [org, scenario.record.id],
      )
    ).rows;
  expect(await alerts()).toEqual([]);
  for (let i = 0; i < 2; i++)
    await messaging.updateDeliveryStatus(
      org,
      'legal-instance',
      'failed-later-1',
      'FAILED',
    );
  // Uma vez só, para o responsável, sem telefone nem conteúdo no título.
  const [alert, ...rest] = await alerts();
  expect(rest).toEqual([]);
  expect(alert).toMatchObject({
    userId: staff,
    entityType: 'JUDICIAL_CASE',
    entityId: scenario.record.id,
  });
  expect(alert!.title).toContain(scenario.record.process_number);
  expect(alert!.title).not.toContain(scenario.phone);
});

// Resposta digitada por uma pessoa na tela Conversas. Antes ia para a outbox
// do Contábil e nunca era enviada (problemas-recorrentes, item 14).
test('WhatsApp SQL: painel reply is delivered and the panel message leaves the queue', async () => {
  const scenario = await messagingScenario();
  // Uma mensagem recebida ontem: é dela que sai a janela de 24 horas.
  await messaging.accept({ ...scenario.inbound, text: 'Oi' });
  await db.query(
    "UPDATE judicial.inbound SET created_at=now()-interval '3 hours' WHERE organization_id=$1 AND phone=$2",
    [org, scenario.phone],
  );
  const conversationId = (
    await db.query<{ id: string }>(
      'SELECT id FROM "Conversation" WHERE "organizationId"=$1 AND "contactId"=$2',
      [org, scenario.contact],
    )
  ).rows[0]!.id;

  // O menu automático já está na fila: esvazia antes, para medir só a
  // resposta do painel.
  while (
    await messaging.dispatchOne(org, 'legal-instance', async () => ({
      providerMessageId: randomUUID(),
    }))
  );
  const messageId = randomUUID();
  await db.query(
    `INSERT INTO "Message"(id,"organizationId","conversationId","whatsappInstanceId",
       "clientMessageId",direction,type,status,content,"createdAt")
     VALUES($1,$2,$3,$4,$5,'OUTBOUND','TEXT','QUEUED',$6,now())`,
    [messageId, org, conversationId, legalInstance, randomUUID(), 'Bom dia!'],
  );
  const entrega = panelReplyDelivery({
    organizationId: org,
    instanceExternalId: 'legal-instance',
    phone: scenario.phone,
    text: 'Bom dia!',
    crmMessageId: messageId,
    approvedByUserId: staff,
  });
  await db.query(entrega.sql, entrega.values as never[]);

  const enviados: { text: string; receivedAt: Date }[] = [];
  expect(
    await messaging.dispatchOne(org, 'legal-instance', async (input) => {
      enviados.push({ text: input.text, receivedAt: input.receivedAt });
      return { providerMessageId: 'wamid.painel' };
    }),
  ).toBe(true);

  expect(enviados).toHaveLength(1);
  expect(enviados[0]!.text).toBe('Bom dia!');
  // A janela conta da última mensagem do cliente, não da hora do clique.
  expect(Date.now() - enviados[0]!.receivedAt.getTime()).toBeGreaterThan(
    2 * 60 * 60_000,
  );

  // A mensagem que já estava na conversa sai da fila; nenhuma outra aparece.
  const mensagens = (
    await db.query<{ id: string; status: string; providerMessageId: string }>(
      `SELECT id, status, "providerMessageId" FROM "Message"
       WHERE "conversationId"=$1 AND direction='OUTBOUND' AND "createdByUserId" IS NULL
         AND content='Bom dia!'`,
      [conversationId],
    )
  ).rows;
  expect(mensagens).toHaveLength(1);
  expect(mensagens[0]!.id).toBe(messageId);
  expect(mensagens[0]!.status).toBe('SENT');
  expect(mensagens[0]!.providerMessageId).toBe('wamid.painel');

  const entregaGravada = (
    await db.query<{ kind: string; status: string; approved_by: string }>(
      'SELECT kind, status, approved_by FROM judicial.deliveries WHERE crm_message_id=$1',
      [messageId],
    )
  ).rows[0]!;
  expect(entregaGravada).toMatchObject({
    kind: 'PANEL_REPLY',
    status: 'ACCEPTED',
    approved_by: staff,
  });
});

// Envio recusado precisa aparecer no painel como falha, com o código do
// provedor, em vez de ficar parecendo enviado.
test('WhatsApp SQL: a rejected panel reply marks the panel message as failed', async () => {
  const scenario = await messagingScenario();
  await messaging.accept({ ...scenario.inbound, text: 'Oi' });
  const conversationId = (
    await db.query<{ id: string }>(
      'SELECT id FROM "Conversation" WHERE "organizationId"=$1 AND "contactId"=$2',
      [org, scenario.contact],
    )
  ).rows[0]!.id;
  // O menu automático já está na fila: esvazia antes, para medir só a
  // resposta do painel.
  while (
    await messaging.dispatchOne(org, 'legal-instance', async () => ({
      providerMessageId: randomUUID(),
    }))
  );
  const messageId = randomUUID();
  await db.query(
    `INSERT INTO "Message"(id,"organizationId","conversationId","whatsappInstanceId",
       "clientMessageId",direction,type,status,content,"createdAt")
     VALUES($1,$2,$3,$4,$5,'OUTBOUND','TEXT','QUEUED',$6,now())`,
    [messageId, org, conversationId, legalInstance, randomUUID(), 'Boa tarde!'],
  );
  const entrega = panelReplyDelivery({
    organizationId: org,
    instanceExternalId: 'legal-instance',
    phone: scenario.phone,
    text: 'Boa tarde!',
    crmMessageId: messageId,
    approvedByUserId: staff,
  });
  await db.query(entrega.sql, entrega.values as never[]);

  await messaging.dispatchOne(org, 'legal-instance', async () => {
    throw Object.assign(new Error('recusado'), { code: 'META_131047' });
  });

  const mensagem = (
    await db.query<{ status: string; failureCode: string }>(
      'SELECT status, "failureCode" FROM "Message" WHERE id=$1',
      [messageId],
    )
  ).rows[0]!;
  expect(mensagem.status).toBe('FAILED');
  expect(mensagem.failureCode).toBe('META_131047');
});

// Sem opt-in registrado, o painel recusa a resposta digitada por uma pessoa
// com WHATSAPP_CONSENT_REQUIRED. A regra é a de docs/uazapi.md: quem escreve
// para o escritório registra um opt-in de SERVICE.
test('WhatsApp SQL: an inbound message records the SERVICE opt-in once', async () => {
  const scenario = await messagingScenario();
  const consentimentos = async () =>
    (
      await db.query<{
        action: string;
        source: string;
        categories: string[];
        evidence: string;
      }>(
        `SELECT action, source, categories, evidence FROM "WhatsAppConsent"
          WHERE "organizationId"=$1 AND "contactId"=$2 ORDER BY "createdAt"`,
        [org, scenario.contact],
      )
    ).rows;
  expect(await consentimentos()).toEqual([]);

  const primeiro = randomUUID();
  await messaging.accept({
    ...scenario.inbound,
    externalId: primeiro,
    text: 'Oi',
  });
  const registrados = await consentimentos();
  expect(registrados).toHaveLength(1);
  expect(registrados[0]).toMatchObject({
    action: 'GRANTED',
    source: 'WHATSAPP_USER_INITIATED',
    evidence: `provider-message:${primeiro}`,
  });
  // O PGlite devolve array como texto ({SERVICE}); o PostgreSQL real, como lista.
  expect(String(registrados[0]!.categories)).toContain('SERVICE');

  // Segunda mensagem não repete o registro.
  await messaging.accept({
    ...scenario.inbound,
    externalId: randomUUID(),
    text: 'Oi de novo',
  });
  expect(await consentimentos()).toHaveLength(1);

  // SAIR revoga, e mensagem comum depois disso não reativa o contato.
  await messaging.accept({
    ...scenario.inbound,
    externalId: randomUUID(),
    text: 'SAIR',
  });
  const depoisDoSair = await consentimentos();
  expect(depoisDoSair).toHaveLength(2);
  expect(depoisDoSair[1]).toMatchObject({ action: 'REVOKED' });

  await messaging.accept({
    ...scenario.inbound,
    externalId: randomUUID(),
    text: 'Oi',
  });
  expect(await consentimentos()).toHaveLength(2);
});

test('WhatsApp SQL: o limite por minuto conta digitação, avisa uma vez e não barra o menu', async () => {
  const scenario = await messagingScenario();
  await clearCatalog();
  const serviceId = await catalogService();
  const receive = (text: string, selectionId?: string) =>
    messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text,
      selectionId,
    });

  // Escolher um horário são vários toques seguidos — o ritmo normal de quem
  // usa o menu, que antes caía no limite e ficava sem resposta (achado 10).
  await receive('Olá');
  for (const selection of [
    'judicial:schedule',
    `judicial:service:${serviceId}`,
  ])
    expect(await receive('', selection)).toEqual({ accepted: true });
  const slot = (await lastDelivery(scenario.phone)).interactive!.options[0]!.id;
  for (let toque = 0; toque < 6; toque += 1)
    expect(await receive('', slot)).toEqual({ accepted: true });

  // Texto livre continua limitado: quatro mais a primeira "Olá" fecham cinco.
  for (let digitada = 0; digitada < 4; digitada += 1)
    expect(await receive('oi')).toEqual({ accepted: true });
  expect(await receive('oi')).toEqual({ limited: true, notified: true });
  const aviso = await lastDelivery(scenario.phone);
  expect(aviso.message).toContain('Aguarde um minuto');
  // Uma explicação por janela, não uma por mensagem.
  expect(await receive('oi')).toEqual({ limited: true });
  expect(
    (
      await db.query(
        "SELECT id FROM judicial.deliveries WHERE organization_id=$1 AND phone=$2 AND kind='RATE_LIMIT_NOTICE'",
        [org, scenario.phone],
      )
    ).rows,
  ).toHaveLength(1);
  // E o menu continua passando mesmo com o texto livre bloqueado: é o caso
  // real do achado, alguém escolhendo horário enquanto o limite estourou.
  expect(await receive('', 'judicial:team')).toEqual({ accepted: true });
  // O teto do total continua existindo: repetir o mesmo toque sem parar é
  // contido, só que aí com explicação, não com silêncio.
  for (let toque = 0; toque < 20; toque += 1)
    await receive('', 'judicial:team');
  expect(await receive('', 'judicial:team')).toEqual({ limited: true });
});

test('WhatsApp SQL: agradecimento não devolve o menu e o funil sai de "Novo contato"', async () => {
  const scenario = await messagingScenario();
  await clearCatalog();
  const serviceId = await catalogService();
  const receive = (text: string, selectionId?: string) =>
    messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text,
      selectionId,
    });
  const etapa = async () =>
    (
      await db.query<{ name: string }>(
        `SELECT s.name FROM "Lead" l JOIN "PipelineStage" s ON s.id=l."pipelineStageId"
         WHERE l."organizationId"=$1 AND l."contactId"=$2`,
        [org, scenario.contact],
      )
    ).rows[0]!.name;

  await receive('Olá');
  expect(await etapa()).toBe('Novo contato');

  await receive('', 'judicial:schedule');
  await receive('', `judicial:service:${serviceId}`);
  const slot = (await lastDelivery(scenario.phone)).interactive!.options[0]!.id;
  await receive('', slot);
  expect((await lastDelivery(scenario.phone)).message).toContain(
    'Agendamento confirmado',
  );
  // Marcar reunião move o lead sozinho: era isso que não acontecia.
  expect(await etapa()).toBe('Em atendimento');

  // Responder "obrigado" à confirmação não recomeça o atendimento.
  await receive('obrigado');
  const resposta = await lastDelivery(scenario.phone);
  expect(resposta.interactive).toBeNull();
  expect(resposta.message).toContain('reunião continua marcada');
});

test('WhatsApp SQL: consulta sem vínculo avisa a equipe, e o OK seguinte não volta ao menu', async () => {
  const phone = `+5511999991${sequence++}`;
  const inbound = {
    organizationId: org,
    instanceId: 'legal-instance',
    externalId: randomUUID(),
    phone,
    text: 'CONSULTAR',
  };
  expect(await messaging.accept(inbound)).toEqual({ accepted: true });
  const recusa = await lastDelivery(phone);
  expect(recusa.message).toContain('Não encontrei nenhum processo vinculado');
  const conversa = (
    await db.query<{ humanRequestReason: string; automationState: string }>(
      `SELECT v."humanRequestReason",v."automationState" FROM "Conversation" v
       JOIN "Contact" c ON c.id=v."contactId"
       WHERE v."organizationId"=$1 AND c.phone=$2`,
      [org, phone],
    )
  ).rows[0]!;
  expect(conversa).toMatchObject({
    humanRequestReason: 'JUDICIAL_GRANT_MISSING',
    automationState: 'WAITING_HUMAN',
  });

  // O "OK" que o cliente responde em seguida caía no menu e recomeçava o
  // atendimento do zero.
  expect(
    await messaging.accept({
      ...inbound,
      externalId: randomUUID(),
      text: 'OK',
    }),
  ).toEqual({ accepted: true });
  const ok = await lastDelivery(phone);
  expect(ok.interactive).toBeNull();
  expect(ok.message).toContain('equipe do escritório já foi avisada');
});

test('SQL: aprovar o vínculo de um contato move o lead para "Cliente"', async () => {
  const scenario = await messagingScenario();
  await messaging.accept({ ...scenario.inbound, text: 'Olá' });
  const etapa = async () =>
    (
      await db.query<{ name: string }>(
        `SELECT s.name FROM "Lead" l JOIN "PipelineStage" s ON s.id=l."pipelineStageId"
         WHERE l."organizationId"=$1 AND l."contactId"=$2`,
        [org, scenario.contact],
      )
    ).rows[0]!.name;
  expect(await etapa()).toBe('Novo contato');
  const outro = await store.createCase(
    org,
    staff,
    `00000${sequence++}-00.2026.8.13.0000`,
    'Outro processo',
  );
  await store.approve(org, staff, outro.id, scenario.contact);
  expect(await etapa()).toBe('Cliente');
  // Etapa final não é desfeita por automação.
  await db.query(
    `UPDATE "Lead" SET "pipelineStageId"=(SELECT id FROM "PipelineStage" WHERE "organizationId"=$1 AND name='Encerrado')
     WHERE "organizationId"=$1 AND "contactId"=$2`,
    [org, scenario.contact],
  );
  await messaging.accept({
    ...scenario.inbound,
    externalId: randomUUID(),
    text: 'FALAR COM A EQUIPE',
  });
  expect(await etapa()).toBe('Encerrado');
});

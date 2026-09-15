import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';
import type { JudicialSnapshot } from '@pacec/judicial';
import { afterAll, beforeAll, expect, test } from 'bun:test';

import { JudicialMessagingStore, JudicialStore } from './index.js';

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
  outsider = randomUUID();
beforeAll(async () => {
  const directory = new URL(
    '../../database/prisma/migrations/',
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
       (SELECT count(*)::int FROM "Message" m JOIN "Conversation" c ON c.id=m."conversationId" WHERE c."organizationId"=$1 AND c."contactId"=$2) AS messages`,
    [org, scenario.contact],
  );
  expect(crm.rows[0]).toEqual({ leads: 1, conversations: 1, messages: 1 });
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
  expect(body).toContain('Primeira consulta');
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
  expect(body).toContain('Sem novidades');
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
  expect(body).toContain('Não foi possível autorizar');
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
  expect(body).toContain('não significa ausência de novidades');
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
  expect(
    await messaging.accept({
      ...scenario.inbound,
      externalId: randomUUID(),
      text: 'ajuda',
    }),
  ).toEqual({ limited: true });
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
  expect(rows.rows).toHaveLength(5);
  expect(
    rows.rows.every(
      (r: unknown) => (r as { status: string }).status === 'UNKNOWN',
    ),
  ).toBe(true);
});

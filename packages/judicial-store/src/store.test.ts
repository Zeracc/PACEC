import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';
import type { JudicialSnapshot } from '@pacec/judicial';
import { afterAll, beforeAll, expect, test } from 'bun:test';

import { JudicialStore } from './index.js';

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
  await db.exec(
    await readFile(
      new URL('../migrations/001_initial.sql', import.meta.url),
      'utf8',
    ),
  );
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

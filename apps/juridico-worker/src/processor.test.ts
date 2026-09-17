import type { JudicialCollector } from '@pacec/judicial';
import type { JudicialStore, QueryJob } from '@pacec/judicial-store';
import { expect, test } from 'bun:test';

import { JudicialQueryProcessor, queryOrigin } from './processor.js';

test('consulta disparada por intimação que falha fica no log com origem, processo e código', async () => {
  const job = {
    id: 'query',
    organization_id: 'office',
    case_id: 'case',
    grant_id: 'grant',
    request_key: 'djen:42:case',
    lease_token: 'token',
    attempts: 3,
    process_number: 'synthetic',
    tribunal: 'TJMG_1G_EPROC',
  } satisfies QueryJob;
  const failed: { code: string; retryable: boolean }[] = [];
  const fake = {
    async claim() {
      return job;
    },
    async renew() {
      return true;
    },
    async complete() {},
    async fail(_job: QueryJob, code: string, retryable: boolean) {
      failed.push({ code, retryable });
    },
  } as unknown as JudicialStore;
  const logged: string[] = [];
  const original = console.error;
  console.error = (line: string) => logged.push(line);
  try {
    const processor = new JudicialQueryProcessor(fake, () => ({
      async collect() {
        throw new Error('EPROC_CAPTCHA_FAILED');
      },
    }));
    await processor.tick();
    await processor.stop();
  } finally {
    console.error = original;
  }
  expect(failed).toEqual([{ code: 'COLLECTION_FAILED', retryable: true }]);
  expect(JSON.parse(logged[0]!)).toMatchObject({
    event: 'judicial.query.failed',
    queryId: 'query',
    caseId: 'case',
    origin: 'DJEN',
    attempt: 3,
    code: 'COLLECTION_FAILED',
    rawMessage: 'EPROC_CAPTCHA_FAILED',
  });
  expect(queryOrigin('whatsapp:instance:message')).toBe('WHATSAPP');
  expect(queryOrigin('4b7a3f1e-0000-4000-8000-000000000000')).toBe('PANEL');
});

test('overlapping ticks share one execution; failed collection never completes', async () => {
  let claims = 0,
    failures = 0,
    completed = 0;
  const job = {
    id: 'test',
    organization_id: 'office',
    case_id: 'case',
    grant_id: 'grant',
    lease_token: 'token',
    attempts: 1,
    process_number: 'synthetic',
    tribunal: 'TJMG_1G',
  } satisfies QueryJob;
  const fake = {
    async claim() {
      claims++;
      return job;
    },
    async renew() {
      return true;
    },
    async complete() {
      completed++;
    },
    async fail() {
      failures++;
    },
  } as unknown as JudicialStore;
  const collector: JudicialCollector = {
    async collect() {
      await new Promise((r) => setTimeout(r, 20));
      throw new Error('synthetic failure');
    },
  };
  const processor = new JudicialQueryProcessor(fake, () => collector);
  await Promise.all([processor.tick(), processor.tick()]);
  expect(claims).toBe(1);
  expect(failures).toBe(1);
  expect(completed).toBe(0);
  await processor.stop();
  await processor.tick();
  expect(claims).toBe(1);
});

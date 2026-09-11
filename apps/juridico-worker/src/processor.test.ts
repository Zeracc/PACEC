import type { JudicialCollector } from '@pacec/judicial';
import type { JudicialStore, QueryJob } from '@pacec/judicial-store';
import { expect, test } from 'bun:test';

import { JudicialQueryProcessor } from './processor.js';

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

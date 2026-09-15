import { realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';

import { expect, test } from 'bun:test';

const consumers = [
  new URL('../package.json', import.meta.url),
  new URL('../../api/package.json', import.meta.url),
  new URL('../../../packages/auth/package.json', import.meta.url),
  new URL('../../../packages/crm/package.json', import.meta.url),
];

async function resolvedCopies(dependency: string) {
  return Promise.all(
    consumers.map(async (consumer) => {
      const resolved = createRequire(consumer).resolve(dependency);
      return realpath(resolved);
    }),
  );
}

test('dependency topology: both APIs, auth and CRM load the same Nest runtime', async () => {
  for (const dependency of [
    '@nestjs/common',
    '@nestjs/core',
    '@nestjs/swagger',
  ]) {
    const copies = await resolvedCopies(dependency);
    expect(new Set(copies).size).toBe(1);
  }
});

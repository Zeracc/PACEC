import { realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';

import { expect, test } from 'bun:test';

// Só o que é do Jurídico: a API contábil deixou de ser comparada na
// separação (entrega 017). Uma segunda cópia do Nest entre estes três derruba
// a injeção de dependência (guardrails 11.1).
const consumers = [
  new URL('../package.json', import.meta.url),
  new URL('../../../packages/juridico-auth/package.json', import.meta.url),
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

test('dependency topology: API, auth and CRM of the Jurídico load the same Nest runtime', async () => {
  for (const dependency of [
    '@nestjs/common',
    '@nestjs/core',
    '@nestjs/swagger',
  ]) {
    const copies = await resolvedCopies(dependency);
    expect(new Set(copies).size).toBe(1);
  }
});

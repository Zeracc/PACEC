import { readdir, readFile } from 'node:fs/promises';

import { testDatabaseUrl } from '@pacec/juridico-database/test-database';
import pg from 'pg';

// Aplica o schema `judicial` no banco de testes do Jurídico, depois das
// migrations Prisma (as tabelas judiciais apontam para "User" e "Contact").
// Faz parte do `bun run juridico:db:test:deploy`.
const url = testDatabaseUrl();
const { hostname, port } = new URL(url);
if (!['localhost', '127.0.0.1'].includes(hostname) || port !== '5433')
  throw new Error(
    `Recusado: ${hostname}:${port} não é o container de testes (localhost:5433).`,
  );

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const diretorio = new URL('../migrations/', import.meta.url);
  const arquivos = (await readdir(diretorio))
    .filter((nome) => nome.endsWith('.sql'))
    .sort();
  // Em bloco único, como o migrate.ts real: três das migrations não são
  // idempotentes, então ou o schema inteiro sobe ou nada muda.
  await client.query('BEGIN');
  try {
    await client.query('DROP SCHEMA IF EXISTS judicial CASCADE');
    for (const nome of arquivos)
      await client.query(await readFile(new URL(nome, diretorio), 'utf8'));
    await client.query('COMMIT');
  } catch (erro) {
    await client.query('ROLLBACK');
    throw erro;
  }
  console.log(`schema judicial aplicado: ${arquivos.length} migrations`);
} finally {
  await client.end();
}

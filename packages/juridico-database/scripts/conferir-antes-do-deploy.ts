import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import pg from 'pg';

// Roda antes do `prisma migrate deploy` do Jurídico. Um banco criado pelas
// migrations do schema único já tem as 28 tabelas: o deploy tentaria criá-las
// de novo, falharia e deixaria a falha registrada. Esse banco passa pela
// migração da entrega 017, não pelo deploy.
const url = process.env.JURIDICO_DATABASE_URL;
if (!url) throw new Error('JURIDICO_DATABASE_URL ausente.');

const conhecidas = new Set(
  readdirSync(resolve(import.meta.dirname, '../prisma/migrations'), {
    withFileTypes: true,
  })
    .filter((entrada) => entrada.isDirectory())
    .map((entrada) => entrada.name),
);

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const { rows: tabela } = await client.query(
    `SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = '_prisma_migrations'`,
  );
  if (!tabela.length) process.exit(0); // banco vazio: o deploy cria tudo

  const { rows } = await client.query<{ migration_name: string }>(
    'SELECT migration_name FROM "_prisma_migrations"',
  );
  const estranhas = rows
    .map((linha) => linha.migration_name)
    .filter((nome) => !conhecidas.has(nome));
  if (estranhas.length) {
    console.error(
      `Este banco ainda está no schema único (${estranhas.length} migrations do @pacec/database).`,
    );
    console.error(
      'Faça o backup verificado e rode `bun run juridico:db:migrar-separacao` (simula) e depois com `-- --executar`.',
    );
    process.exit(1);
  }
} finally {
  await client.end();
}

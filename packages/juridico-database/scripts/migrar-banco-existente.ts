import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import pg from 'pg';

// Leva um banco do Jurídico criado pelas migrations do @pacec/database (schema
// único, 44 tabelas) para o schema próprio do Jurídico (28 tabelas), sem
// recriar o banco e sem tocar nas 28 tabelas que ficam (entrega 017).
//
//   bun --env-file=.env.juridico packages/juridico-database/scripts/migrar-banco-existente.ts
//   ... --executar
//
// Simula por padrão. Só executa comandos de uma lista fechada; qualquer outro
// que o Prisma proponha interrompe tudo. Backup verificado antes de --executar
// (guardrails 9). O schema `judicial` não é tocado.

const executar = process.argv.includes('--executar');
const pacote = resolve(import.meta.dirname, '..');
const inicial = '20260922120000_juridico_inicial';

const url = process.env.JURIDICO_DATABASE_URL;
if (!url) throw new Error('JURIDICO_DATABASE_URL ausente.');
const alvo = new URL(url);
console.log(
  `Banco: ${alvo.hostname}:${alvo.port}${alvo.pathname} (${executar ? 'EXECUTAR' : 'simulação'})`,
);

const tabelasDoContabil = new Set([
  'BusinessProcessHistory',
  'CompanyOnboarding',
  'LeadAlert',
  'LeadDocument',
  'MessageMedia',
  'OnboardingDocument',
  'OnboardingHistory',
  'OnboardingIssue',
  'OnboardingPartner',
  'Payment',
  'PaymentWebhookEvent',
  'Proposal',
  'ProposalEvent',
  'Sale',
  'ServiceDocumentRequirement',
  'ServicePrice',
]);
/** Chaves de tabelas que ficam para tabelas que saem; a coluna continua. */
const chavesParaFora = new Set([
  'BusinessProcess_saleId_fkey',
  'ProcessChecklistItem_requirementId_fkey',
]);

/** Comandos aceitos. Tudo o mais aborta. */
function permitido(comando: string): boolean {
  const c = comando.replace(/\s+/g, ' ').trim();
  let m = /^DROP TABLE "(\w+)"$/.exec(c);
  if (m) return tabelasDoContabil.has(m[1]!);
  if (/^DROP TYPE "\w+"$/.test(c)) return true; // o Postgres recusa tipo em uso
  m = /^ALTER TABLE "(\w+)" DROP CONSTRAINT "(\w+)"$/.exec(c);
  if (m) return tabelasDoContabil.has(m[1]!) || chavesParaFora.has(m[2]!);
  if (/^ALTER TABLE "\w+" ALTER COLUMN "(id|updatedAt)" DROP DEFAULT$/.test(c))
    return true;
  // Banco anterior à entrega 014: a única coluna que pode faltar.
  if (c === 'ALTER TABLE "Organization" ADD COLUMN "canceledAt" TIMESTAMPTZ(3)')
    return true;
  return /^ALTER INDEX "\w+" RENAME TO "\w+"$/.test(c);
}

async function prisma(...args: string[]) {
  const processo = Bun.spawn(['bunx', 'prisma', ...args], {
    cwd: pacote,
    env: { ...process.env, JURIDICO_PRISMA_TEST_DATABASE: '' },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [saida, erro, codigo] = await Promise.all([
    new Response(processo.stdout).text(),
    new Response(processo.stderr).text(),
    processo.exited,
  ]);
  return { saida, erro, codigo };
}

async function diferenca() {
  const r = await prisma(
    'migrate',
    'diff',
    '--from-config-datasource',
    '--to-schema',
    'prisma/schema.prisma',
    '--script',
  );
  if (r.codigo !== 0) throw new Error(`prisma migrate diff falhou:\n${r.erro}`);
  return r.saida
    .split(/;\s*\n/)
    .map((trecho) => trecho.replace(/^--.*$/gm, '').trim())
    .filter(Boolean);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const { rows: migracoes } = await client.query<{
    migration_name: string;
    finished_at: Date | null;
  }>('SELECT migration_name, finished_at FROM "_prisma_migrations"');
  const nomes = new Set(migracoes.map((linha) => linha.migration_name));

  if (nomes.size === 1 && nomes.has(inicial)) {
    console.log('Já está no schema do Jurídico. Nada a fazer.');
    process.exit(0);
  }
  if (!nomes.size || nomes.has(inicial))
    throw new Error(
      'O banco não foi criado pelas migrations do schema único; nada a migrar por aqui.',
    );
  if (migracoes.some((linha) => !linha.finished_at))
    throw new Error('Há migration com falha registrada. Resolva antes.');

  const comandos = await diferenca();
  const recusados = comandos.filter((comando) => !permitido(comando));
  if (recusados.length) {
    console.error('Comandos fora da lista aceita — nada foi alterado:');
    for (const comando of recusados) console.error(`  ${comando}`);
    process.exit(1);
  }

  console.log(`\n${comandos.length} comandos, todos na lista aceita.`);
  console.log('Tabelas do Contábil que saem, com as linhas que têm:');
  for (const tabela of [...tabelasDoContabil].sort()) {
    const existe = comandos.some((c) => c === `DROP TABLE "${tabela}"`);
    if (!existe) continue;
    const { rows } = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM "${tabela}"`,
    );
    console.log(`  ${tabela.padEnd(28)} ${rows[0]!.n}`);
  }

  if (!executar) {
    console.log('\nSimulação: nada foi alterado. Rode com --executar.');
    process.exit(0);
  }

  // Registro da migration nova com o mesmo checksum que o Prisma calcula, na
  // mesma transação: ou o banco muda e fica registrado, ou nada muda.
  const sql = readFileSync(
    resolve(pacote, 'prisma/migrations', inicial, 'migration.sql'),
  );
  const checksum = createHash('sha256').update(sql).digest('hex');
  await client.query('BEGIN');
  try {
    for (const comando of comandos) await client.query(comando);
    await client.query('DELETE FROM "_prisma_migrations"');
    await client.query(
      `INSERT INTO "_prisma_migrations"
         (id, checksum, finished_at, migration_name, started_at, applied_steps_count)
       VALUES ($1, $2, now(), $3, now(), 1)`,
      [randomUUID(), checksum, inicial],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }

  const restante = await diferenca();
  if (restante.length)
    throw new Error(
      `Depois da migração ainda há diferença com o schema:\n${restante.join('\n')}`,
    );
  const status = await prisma('migrate', 'status');
  if (status.codigo !== 0)
    throw new Error(
      `prisma migrate status falhou:\n${status.saida}${status.erro}`,
    );
  console.log('\nMigrado. O banco bate com o schema do Jurídico.');
} finally {
  await client.end();
}

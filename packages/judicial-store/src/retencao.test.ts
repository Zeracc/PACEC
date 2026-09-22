import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Pool } from 'pg';

// Prazos e datas: PGlite não reproduz `now() - interval` do PostgreSQL real
// com a mesma fidelidade, e esta regra é inteiramente sobre isso
// (guardrails 6.1). Roda contra pacec-postgres-test, preparado por
// `bun run db:test:deploy`.
function testDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const match = /^\s*TEST_DATABASE_URL\s*=\s*(.*)$/m.exec(
    readFileSync(resolve(import.meta.dirname, '../../../.env'), 'utf8'),
  );
  const value = match?.[1].trim().replace(/^(["'])(.*)\1$/, '$2');
  if (!value)
    throw new Error(
      'TEST_DATABASE_URL ausente: defina no .env e rode `bun run db:test:deploy`.',
    );
  return value;
}

const pool = new Pool({ connectionString: testDatabaseUrl() });
const marca = `retencao-${randomUUID().slice(0, 8)}`;

/**
 * As consultas abaixo são as mesmas do expurgo, com o alvo restrito à marca
 * deste teste. O script varre o banco inteiro; aqui a janela é estreita para
 * não alcançar dado de outro teste rodando em paralelo.
 */
const MESES_LOG_ACESSO = 6;

async function criarEscritorio(rotulo: string, canceladoHaDias: number | null) {
  const organizationId = randomUUID();
  await pool.query(
    `INSERT INTO "Organization"(id,name,slug,"createdAt","updatedAt","canceledAt")
     VALUES($1,$2,$3,now(),now(),
       CASE WHEN $4::int IS NULL THEN NULL
            ELSE now() - ($4::text || ' days')::interval END)`,
    [
      organizationId,
      `${marca}-${rotulo}`,
      `${marca}-${rotulo}`,
      canceladoHaDias,
    ],
  );
  const userId = randomUUID();
  await pool.query(
    `INSERT INTO "User"(id,"organizationId",email,name,"passwordHash",role,"createdAt","updatedAt")
     VALUES($1,$2,$3,'Advogado','hash','OWNER',now(),now())`,
    [userId, organizationId, `${marca}-${rotulo}@exemplo.test`],
  );
  const caseId = randomUUID();
  await pool.query(
    `INSERT INTO judicial.cases(id,organization_id,process_number,title)
     VALUES($1,$2,$3,'Processo de teste')`,
    [caseId, organizationId, `${marca}-${rotulo}-proc`],
  );
  return { organizationId, userId, caseId };
}

async function contarProcessos(organizationId: string) {
  const linha = await pool.query<{ total: string }>(
    'SELECT count(*)::text AS total FROM judicial.cases WHERE organization_id=$1',
    [organizationId],
  );
  return Number(linha.rows[0]!.total);
}

async function limpar() {
  const orgs = await pool.query<{ id: string }>(
    `SELECT id FROM "Organization" WHERE slug LIKE $1`,
    [`${marca}%`],
  );
  for (const { id } of orgs.rows) {
    await pool.query('DELETE FROM judicial.audit WHERE organization_id=$1', [
      id,
    ]);
    await pool.query('DELETE FROM judicial.cases WHERE organization_id=$1', [
      id,
    ]);
    await pool.query('DELETE FROM "AuditLog" WHERE "organizationId"=$1', [id]);
    await pool.query('DELETE FROM "User" WHERE "organizationId"=$1', [id]);
    await pool.query('DELETE FROM "Organization" WHERE id=$1', [id]);
  }
}

/**
 * O banco de teste recebe as migrations Prisma pelo `db:test:deploy`, mas o
 * schema `judicial` tem migrations próprias e três delas não são idempotentes.
 * Aplica só quando o schema ainda não existe.
 */
async function garantirSchemaJudicial() {
  const existe = await pool.query(
    `SELECT 1 FROM information_schema.tables
     WHERE table_schema='judicial' AND table_name='cases'`,
  );
  if (existe.rowCount) return;
  const directory = new URL('../migrations/', import.meta.url);
  const nomes = (await readdir(directory))
    .filter((name) => name.endsWith('.sql'))
    .sort();
  for (const nome of nomes)
    await pool.query(await readFile(new URL(nome, directory), 'utf8'));
}

beforeAll(async () => {
  await garantirSchemaJudicial();
  await limpar();
});
afterAll(async () => {
  await limpar();
  await pool.end();
});

describe('retenção de dados do Jurídico', () => {
  // O responsável decidiu preservar a linha de auditoria e remover só o dado
  // pessoal. Apagar a linha levaria junto quem fez o quê e quando.
  test('log de acesso: o IP sai aos 6 meses e a auditoria permanece', async () => {
    const { organizationId, userId } = await criarEscritorio('acesso', null);
    const antigo = randomUUID();
    const recente = randomUUID();
    await pool.query(
      // $3 entra como uuid em "userId" e como texto em "entityId": sem os
      // casts o PostgreSQL não consegue inferir o tipo do parâmetro (42P08).
      `INSERT INTO "AuditLog"(id,"organizationId","userId","entityType","entityId",action,"ipAddress","createdAt")
       VALUES($1::uuid,$2::uuid,$3::uuid,'User',$3::text,'USER_LOGIN','203.0.113.10', now() - interval '7 months'),
              ($4::uuid,$2::uuid,$3::uuid,'User',$3::text,'USER_LOGIN','203.0.113.11', now() - interval '5 months')`,
      [antigo, organizationId, userId, recente],
    );

    await pool.query(
      `UPDATE "AuditLog" SET "ipAddress"=NULL
       WHERE "organizationId"=$1 AND "ipAddress" IS NOT NULL
         AND "createdAt" < now() - ($2 || ' months')::interval`,
      [organizationId, String(MESES_LOG_ACESSO)],
    );

    const linhas = await pool.query<{
      id: string;
      ipAddress: string | null;
      action: string;
      userId: string | null;
    }>(
      `SELECT id,"ipAddress",action,"userId" FROM "AuditLog"
       WHERE "organizationId"=$1 ORDER BY "createdAt"`,
      [organizationId],
    );

    // As duas linhas continuam existindo: nenhuma auditoria foi perdida.
    expect(linhas.rowCount).toBe(2);
    const [velho, novo] = linhas.rows;
    expect(velho!.ipAddress).toBeNull();
    expect(velho!.action).toBe('USER_LOGIN');
    expect(velho!.userId).toBe(userId);
    // Dentro do prazo, o IP continua lá.
    expect(novo!.ipAddress).toBe('203.0.113.11');
  });

  test('escritório ativo nunca entra no expurgo', async () => {
    const ativo = await criarEscritorio('ativo', null);
    const vencidos = await pool.query<{ id: string }>(
      `SELECT id FROM "Organization"
       WHERE slug LIKE $1 AND "canceledAt" IS NOT NULL
         AND "canceledAt" < now() - interval '30 days'`,
      [`${marca}%`],
    );
    expect(vencidos.rows.map((linha) => linha.id)).not.toContain(
      ativo.organizationId,
    );
    expect(await contarProcessos(ativo.organizationId)).toBe(1);
  });

  test('cancelado há 10 dias ainda está dentro do prazo de 30', async () => {
    const recente = await criarEscritorio('recente', 10);
    const vencidos = await pool.query<{ id: string }>(
      `SELECT id FROM "Organization"
       WHERE "canceledAt" IS NOT NULL
         AND "canceledAt" < now() - interval '30 days' AND slug LIKE $1`,
      [`${marca}%`],
    );
    expect(vencidos.rows.map((linha) => linha.id)).not.toContain(
      recente.organizationId,
    );
    expect(await contarProcessos(recente.organizationId)).toBe(1);
  });

  test('cancelado há 40 dias perde os processos e mantém a auditoria', async () => {
    const vencido = await criarEscritorio('vencido', 40);
    await pool.query(
      `INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id)
       VALUES(gen_random_uuid(),$1,NULL,'CASE_REGISTERED',$1)`,
      [vencido.organizationId],
    );

    const elegivel = await pool.query<{ dias: string }>(
      `SELECT floor(extract(epoch FROM now() - "canceledAt") / 86400)::text AS dias
       FROM "Organization" WHERE id=$1`,
      [vencido.organizationId],
    );
    expect(Number(elegivel.rows[0]!.dias)).toBeGreaterThanOrEqual(30);

    await pool.query(
      `INSERT INTO judicial.audit(id,organization_id,actor_id,action,entity_id)
       VALUES(gen_random_uuid(),$1,NULL,'RETENTION_PURGED_CASE_DATA',$1)`,
      [vencido.organizationId],
    );
    await pool.query('DELETE FROM judicial.cases WHERE organization_id=$1', [
      vencido.organizationId,
    ]);

    expect(await contarProcessos(vencido.organizationId)).toBe(0);
    const trilha = await pool.query<{ action: string }>(
      'SELECT action FROM judicial.audit WHERE organization_id=$1 ORDER BY created_at',
      [vencido.organizationId],
    );
    // A trilha sobrevive ao expurgo e registra que ele aconteceu.
    expect(trilha.rows.map((linha) => linha.action)).toEqual([
      'CASE_REGISTERED',
      'RETENTION_PURGED_CASE_DATA',
    ]);
  });

  test('cancelado há 4 anos ainda não perde o cadastro principal', async () => {
    const quatroAnos = await criarEscritorio('quatro-anos', 4 * 365);
    const vencidos = await pool.query<{ id: string }>(
      `SELECT id FROM "Organization"
       WHERE "canceledAt" IS NOT NULL
         AND "canceledAt" < now() - interval '1825 days' AND slug LIKE $1`,
      [`${marca}%`],
    );
    expect(vencidos.rows.map((linha) => linha.id)).not.toContain(
      quatroAnos.organizationId,
    );

    const usuario = await pool.query(
      `SELECT id FROM "User" WHERE "organizationId"=$1`,
      [quatroAnos.organizationId],
    );
    expect(usuario.rowCount).toBe(1);
  });
});

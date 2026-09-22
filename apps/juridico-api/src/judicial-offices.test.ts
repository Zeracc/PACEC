import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

// Encerrar um escritório agenda a exclusão dos dados dos clientes dele
// (docs/juridico-runtime.md, "Retenção de dados"). A regra vive em
// PostgreSQL real, não em PGlite: a coluna `canceledAt` e a auditoria
// precisam ser as verdadeiras (guardrails 6.1).
function testDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const match = /^\s*TEST_DATABASE_URL\s*=\s*(.*)$/m.exec(
    readFileSync(resolve(import.meta.dirname, '../../../.env'), 'utf8'),
  );
  const value = match?.[1].trim().replace(/^(["'])(.*)\1$/, '$2');
  if (!value) throw new Error('TEST_DATABASE_URL ausente.');
  return value;
}

process.env.DATABASE_URL = testDatabaseUrl();

const { getPrismaClient, disconnectPrisma } = await import('@pacec/database');
const { JudicialOfficesController } =
  await import('./judicial-offices.controller.js');

const controller = new JudicialOfficesController();
const marca = `escritorios-${randomUUID().slice(0, 8)}`;

/** O dono do sistema é um id na variável de ambiente, nunca um papel. */
const donoDoSistema = randomUUID();
const naoDono = randomUUID();
process.env.JURIDICO_SYSTEM_ADMIN_USER_IDS = donoDoSistema;

function sessao(id: string, organizationId: string) {
  return {
    id,
    organizationId,
    role: 'OWNER' as const,
    sessionId: randomUUID(),
    email: `${id}@exemplo.test`,
    name: 'Pessoa',
  };
}

async function criarEscritorio(rotulo: string, userId: string) {
  const prisma = getPrismaClient();
  const organization = await prisma.organization.create({
    data: { name: `${marca}-${rotulo}`, slug: `${marca}-${rotulo}` },
  });
  await prisma.user.create({
    data: {
      id: userId,
      organizationId: organization.id,
      email: `${marca}-${rotulo}@exemplo.test`,
      name: 'Advogado',
      passwordHash: 'hash',
      role: 'OWNER',
    },
  });
  return organization;
}

async function limpar() {
  const prisma = getPrismaClient();
  const orgs = await prisma.organization.findMany({
    where: { slug: { startsWith: marca } },
    select: { id: true },
  });
  const organizationId = { in: orgs.map((linha) => linha.id) };
  await prisma.auditLog.deleteMany({ where: { organizationId } });
  await prisma.contact.deleteMany({ where: { organizationId } });
  await prisma.user.deleteMany({ where: { organizationId } });
  await prisma.organization.deleteMany({ where: { id: organizationId } });
}

/**
 * Verificação explícita em vez de `expect(...).rejects.toThrow()`: o matcher
 * do bun:test pendura com as exceções do Nest
 * (docs/problemas-recorrentes.md, item 12).
 */
async function esperaRecusa(promise: Promise<unknown>, trecho: string) {
  try {
    await promise;
  } catch (error) {
    expect((error as Error).message).toContain(trecho);
    return;
  }
  throw new Error(`Esperava recusa com "${trecho}", mas a chamada passou.`);
}

let meu: { id: string; name: string };
let outro: { id: string; name: string };

beforeAll(async () => {
  await limpar();
  meu = await criarEscritorio('meu', donoDoSistema);
  outro = await criarEscritorio('outro', naoDono);
  // Dado de cliente no outro escritório, para provar que a tela não o alcança.
  await getPrismaClient().contact.create({
    data: {
      organizationId: outro.id,
      phone: '+5531988887777',
      name: 'Cliente Sigiloso',
      email: 'sigiloso@exemplo.test',
    },
  });
});

afterAll(async () => {
  await limpar();
  await disconnectPrisma();
});

describe('escritórios: encerrar e reativar', () => {
  test('só o dono do sistema enxerga e altera', async () => {
    const intruso = sessao(naoDono, outro.id);
    await esperaRecusa(
      controller.list(intruso),
      'Somente o responsável pelo sistema encerra ou reativa um escritório.',
    );
    await esperaRecusa(
      controller.cancel(intruso, meu.id, { confirmacao: meu.name }),
      'Somente o responsável pelo sistema',
    );
    await esperaRecusa(
      controller.reactivate(intruso, meu.id),
      'Somente o responsável pelo sistema',
    );
  });

  // Esta tela cruza escritórios de propósito, mas administra a locação, não o
  // conteúdo dela: nenhuma rota pode devolver dado de cliente alheio.
  test('a listagem não devolve dado de cliente de outro escritório', async () => {
    const { escritorios } = await controller.list(
      sessao(donoDoSistema, meu.id),
    );
    const alheio = escritorios.find((item) => item.id === outro.id);
    expect(alheio).toBeDefined();
    expect(alheio!.nome).toBe(outro.name);
    expect(alheio!.ehOMeu).toBe(false);
    // Nome, slug, datas e contagem — e nada mais.
    expect(Object.keys(alheio!).sort()).toEqual(
      [
        'canceladoEm',
        'criadoEm',
        'ehOMeu',
        'id',
        'nome',
        'slug',
        'usuarios',
      ].sort(),
    );
    const bruto = JSON.stringify(escritorios);
    expect(bruto).not.toContain('Cliente Sigiloso');
    expect(bruto).not.toContain('+5531988887777');
    expect(bruto).not.toContain('sigiloso@exemplo.test');
  });

  test('confirmação errada não encerra nada', async () => {
    const dono = sessao(donoDoSistema, meu.id);
    await esperaRecusa(
      controller.cancel(dono, outro.id, { confirmacao: 'nome errado' }),
      'exatamente como aparece',
    );

    const intacto = await getPrismaClient().organization.findUniqueOrThrow({
      where: { id: outro.id },
      select: { canceledAt: true },
    });
    expect(intacto.canceledAt).toBeNull();
  });

  test('encerrar grava a data e a auditoria; reativar desfaz', async () => {
    const dono = sessao(donoDoSistema, meu.id);
    const prisma = getPrismaClient();

    const encerrado = await controller.cancel(dono, outro.id, {
      confirmacao: outro.name,
      motivo: 'contrato encerrado',
    });
    expect(encerrado.canceladoEm).toBeInstanceOf(Date);
    // Encerrar também não devolve nada além do próprio contrato.
    expect(Object.keys(encerrado).sort()).toEqual(['canceladoEm', 'id']);

    const depois = await prisma.organization.findUniqueOrThrow({
      where: { id: outro.id },
      select: { canceledAt: true },
    });
    expect(depois.canceledAt).not.toBeNull();

    // Encerrar duas vezes não reinicia a contagem da retenção.
    await esperaRecusa(
      controller.cancel(dono, outro.id, { confirmacao: outro.name }),
      'já está encerrado',
    );

    const devolvido = await controller.reactivate(dono, outro.id);
    expect(Object.keys(devolvido).sort()).toEqual(['canceladoEm', 'id']);
    const reativado = await prisma.organization.findUniqueOrThrow({
      where: { id: outro.id },
      select: { canceledAt: true },
    });
    expect(reativado.canceledAt).toBeNull();

    // A auditoria fica no escritório encerrado, e registra quem agiu de fora.
    const trilha = await prisma.auditLog.findMany({
      where: { organizationId: outro.id },
      select: { action: true, userId: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(trilha.map((linha) => linha.action)).toEqual([
      'OFFICE_CANCELED',
      'OFFICE_REACTIVATED',
    ]);
    expect(trilha.every((linha) => linha.userId === donoDoSistema)).toBe(true);
  });
});

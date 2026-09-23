import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client.js';

// Chave própria: enquanto os dois pacotes de banco convivem no monorepo, um
// processo não pode receber o client do schema do Contábil por engano.
type PrismaGlobal = typeof globalThis & { pacecJuridicoPrisma?: PrismaClient };

function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/**
 * Client do banco do Jurídico, compartilhado pela API e pelo worker. A URL é
 * `DATABASE_URL`, que o runtime iguala a `JURIDICO_DATABASE_URL` depois de
 * conferir que não é o banco do Contábil (judicial-store/src/isolation.ts).
 */
export function getPrismaClient(): PrismaClient {
  const globalForPrisma = globalThis as PrismaGlobal;
  if (globalForPrisma.pacecJuridicoPrisma)
    return globalForPrisma.pacecJuridicoPrisma;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new Error('DATABASE_URL must be defined before using Prisma.');

  const client = createPrismaClient(connectionString);
  if (process.env.NODE_ENV !== 'production')
    globalForPrisma.pacecJuridicoPrisma = client;
  return client;
}

/** Fecha o client compartilhado no desligamento da API e do worker. */
export async function disconnectPrisma(): Promise<void> {
  const globalForPrisma = globalThis as PrismaGlobal;
  if (!globalForPrisma.pacecJuridicoPrisma) return;

  await globalForPrisma.pacecJuridicoPrisma.$disconnect();
  delete globalForPrisma.pacecJuridicoPrisma;
}

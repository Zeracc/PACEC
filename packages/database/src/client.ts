import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client.js';

type PrismaGlobal = typeof globalThis & { pacecPrisma?: PrismaClient };

function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/** Returns a process-wide client shared by the API and background worker. */
export function getPrismaClient(): PrismaClient {
  const globalForPrisma = globalThis as PrismaGlobal;
  if (globalForPrisma.pacecPrisma) return globalForPrisma.pacecPrisma;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new Error('DATABASE_URL must be defined before using Prisma.');

  const client = createPrismaClient(connectionString);
  if (process.env.NODE_ENV !== 'production')
    globalForPrisma.pacecPrisma = client;
  return client;
}

/** Safely closes the shared client during API and worker shutdown. */
export async function disconnectPrisma(): Promise<void> {
  const globalForPrisma = globalThis as PrismaGlobal;
  if (!globalForPrisma.pacecPrisma) return;

  await globalForPrisma.pacecPrisma.$disconnect();
  delete globalForPrisma.pacecPrisma;
}

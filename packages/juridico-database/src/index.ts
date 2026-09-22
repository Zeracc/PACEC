import { getPrismaClient } from './client.js';
import { createRepositories, type Repositories } from './repositories.js';

export * from '../generated/prisma/client.js';
export * from './client.js';
export * from './repositories.js';

/** Executa uma unidade de trabalho numa única transação do PostgreSQL. */
export async function withTransaction<T>(
  operation: (repositories: Repositories) => Promise<T>,
): Promise<T> {
  return getPrismaClient().$transaction((transaction) =>
    operation(createRepositories(transaction)),
  );
}

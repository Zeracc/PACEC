import type { Prisma } from '../generated/prisma/client.js';
import { getPrismaClient } from './client.js';
import { createRepositories, type Repositories } from './repositories.js';

export * from '../generated/prisma/client.js';
export * from './client.js';
export * from './repositories.js';

/**
 * Executa uma unidade de trabalho numa única transação do PostgreSQL.
 *
 * O segundo argumento é o cliente da transação, para SQL que não passa pelos
 * repositórios — hoje só a entrega da resposta do painel, que precisa ser
 * gravada junto com a mensagem (`@pacec/judicial-store`, `panelReplyDelivery`).
 */
export async function withTransaction<T>(
  operation: (
    repositories: Repositories,
    transaction: Prisma.TransactionClient,
  ) => Promise<T>,
): Promise<T> {
  return getPrismaClient().$transaction((transaction) =>
    operation(createRepositories(transaction), transaction),
  );
}

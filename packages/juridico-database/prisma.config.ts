import { resolve } from 'node:path';

import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// Só o .env.juridico: o banco do Jurídico nunca vem do .env do Contábil
// (guardrails 3.1). Variáveis já definidas no processo prevalecem.
dotenv.config({ path: resolve(import.meta.dirname, '../../.env.juridico') });

// Banco de testes do Jurídico: um banco próprio dentro do container
// descartável pacec-postgres-test (tmpfs, porta 5433), separado do
// pacec_test que recebe o schema do Contábil.
const testDatabaseUrl =
  process.env.JURIDICO_TEST_DATABASE_URL ??
  'postgresql://pacec:pacec@localhost:5433/pacec_juridico_test';

const databaseUrl =
  (process.env.JURIDICO_PRISMA_TEST_DATABASE === 'true'
    ? testDatabaseUrl
    : process.env.JURIDICO_DATABASE_URL) ??
  'postgresql://invalid:invalid@localhost:5432/invalid';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    url: databaseUrl,
    shadowDatabaseUrl:
      process.env.JURIDICO_SHADOW_DATABASE_URL ??
      'postgresql://pacec:pacec@localhost:5433/pacec_juridico_shadow',
  },
});

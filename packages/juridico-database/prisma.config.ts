import { resolve } from 'node:path';

import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

import { testDatabaseUrl } from './src/test-database.js';

// Só o .env.juridico: o banco do Jurídico nunca vem do .env do Contábil
// (guardrails 3.1). Variáveis já definidas no processo prevalecem.
dotenv.config({ path: resolve(import.meta.dirname, '../../.env.juridico') });

const databaseUrl =
  (process.env.JURIDICO_PRISMA_TEST_DATABASE === 'true'
    ? testDatabaseUrl()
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

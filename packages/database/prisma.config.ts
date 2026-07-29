import { resolve } from 'node:path';

import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

dotenv.config({ path: resolve(import.meta.dirname, '../../.env') });

const databaseUrl =
  (process.env.PRISMA_TEST_DATABASE === 'true'
    ? process.env.TEST_DATABASE_URL
    : process.env.DATABASE_URL) ??
  'postgresql://invalid:invalid@localhost:5432/invalid';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'bun prisma/seed.ts',
  },
  datasource: {
    url: databaseUrl,
    shadowDatabaseUrl:
      process.env.SHADOW_DATABASE_URL ??
      'postgresql://pacec:pacec@localhost:5432/pacec_shadow?schema=public',
  },
});

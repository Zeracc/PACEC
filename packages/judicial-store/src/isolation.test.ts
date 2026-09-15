import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'bun:test';

import {
  configureJudicialDatabase,
  describeDatabaseTarget,
  parseEnvironmentFile,
} from './isolation.js';

const contabil = [
  '# Contábil',
  'DATABASE_URL=postgresql://pacec:pacec@localhost:5432/pacec?schema=public',
  'TEST_DATABASE_URL="postgresql://pacec:pacec@localhost:5433/pacec_test"',
  'ENCRYPTION_KEY=contabil-encryption-key',
  'JWT_SECRET=contabil-jwt-secret',
  'META_WEBHOOK_VERIFY_TOKEN=contabil-verify-token',
].join('\n');
const contabilFile = join(
  mkdtempSync(join(tmpdir(), 'juridico-isolation-')),
  '.env',
);
writeFileSync(contabilFile, contabil);
const juridicoUrl =
  'postgresql://juridico:secret@localhost:5544/pacec_juridico?schema=public';

const configure = (environment: Record<string, string | undefined>) =>
  configureJudicialDatabase(environment, contabilFile);

test('isolation: separate juridico database is accepted and exported to Prisma', () => {
  const environment: Record<string, string | undefined> = {
    JURIDICO_DATABASE_URL: juridicoUrl,
    ENCRYPTION_KEY: 'juridico-encryption-key',
    JURIDICO_JWT_SECRET: 'juridico-jwt-secret',
  };
  expect(configure(environment)).toBe(juridicoUrl);
  expect(environment.DATABASE_URL).toBe(juridicoUrl);
});

test('isolation: juridico runtime refuses the contábil and test databases', () => {
  for (const url of [
    'postgresql://other:other@127.0.0.1:5432/pacec',
    'postgresql://pacec:pacec@localhost:5433/pacec_test',
  ])
    expect(() => configure({ JURIDICO_DATABASE_URL: url })).toThrow(
      'JURIDICO_MUST_NOT_SHARE_CONTABIL: DATABASE',
    );
});

test('isolation: juridico runtime refuses contábil secrets', () => {
  expect(() =>
    configure({
      JURIDICO_DATABASE_URL: juridicoUrl,
      ENCRYPTION_KEY: 'contabil-encryption-key',
      JURIDICO_JWT_SECRET: 'contabil-jwt-secret',
      META_WEBHOOK_VERIFY_TOKEN: 'contabil-verify-token',
    }),
  ).toThrow(
    'JURIDICO_MUST_NOT_SHARE_CONTABIL: ENCRYPTION_KEY, JURIDICO_JWT_SECRET, META_WEBHOOK_VERIFY_TOKEN',
  );
});

test('isolation: loading the contábil .env into the juridico runtime is refused', () => {
  expect(() => configure({ DATABASE_URL: juridicoUrl })).toThrow(
    'JURIDICO_DATABASE_URL_REQUIRED',
  );
  expect(() =>
    configure({
      JURIDICO_DATABASE_URL: juridicoUrl,
      DATABASE_URL: 'postgresql://pacec:pacec@localhost:5432/pacec',
    }),
  ).toThrow('DATABASE_URL_MUST_MATCH_JURIDICO_DATABASE_URL');
});

test('isolation: without a contábil .env (CI, containers) only the juridico URL is required', () => {
  expect(
    configureJudicialDatabase(
      { JURIDICO_DATABASE_URL: juridicoUrl },
      join(tmpdir(), 'missing-contabil-environment'),
    ),
  ).toBe(juridicoUrl);
});

test('isolation: target description never exposes credentials', () => {
  expect(describeDatabaseTarget(juridicoUrl)).toBe(
    'localhost:5544/pacec_juridico',
  );
  expect(parseEnvironmentFile(contabil).TEST_DATABASE_URL).toBe(
    'postgresql://pacec:pacec@localhost:5433/pacec_test',
  );
});

test('isolation: juridico scripts load only .env.juridico', () => {
  const scripts = [
    '../../../package.json',
    '../../../apps/juridico-api/package.json',
    '../../../apps/juridico-worker/package.json',
    '../../../apps/juridico-web/package.json',
  ].flatMap((path) =>
    Object.entries(
      JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
        .scripts as Record<string, string>,
    ).filter(([name, command]) =>
      path === '../../../package.json'
        ? name.startsWith('juridico:') || name.startsWith('dev:juridico')
        : command.includes('--env-file'),
    ),
  );
  expect(scripts.length).toBeGreaterThan(0);
  for (const [name, command] of scripts)
    expect(`${name}: ${command}`).not.toMatch(
      /--env-file=(\.\.\/\.\.\/)?\.env(\s|$)/,
    );
  // Startup and Prisma migrations validate the target before touching a database.
  const root = Object.fromEntries(scripts);
  for (const name of [
    'dev:juridico',
    'juridico:db:status',
    'juridico:db:deploy',
  ])
    expect(root[name]).toStartWith(
      'bun --env-file=.env.juridico packages/judicial-store/src/check-environment.ts && ',
    );
});

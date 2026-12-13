import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import { loadApiEnvironment } from './env.js';

const originalEnvironment = { ...process.env };
afterEach(() => {
  process.env = { ...originalEnvironment };
});

test('the committed environment example starts the local mock API', () => {
  process.env = dotenv.parse(
    readFileSync(resolve(__dirname, '../../../../.env.example')),
  );
  const environment = loadApiEnvironment();
  expect(environment.WHATSAPP_PROVIDER).toBe('mock');
  expect(environment.PAYMENT_PROVIDER).toBe('mock');
  expect(environment.STORAGE_PROVIDER).toBe('local');
  expect(environment.REDIS_URL).toBeUndefined();
});

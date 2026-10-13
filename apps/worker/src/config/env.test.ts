import { readFileSync } from 'node:fs';

import { afterEach, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import { loadWorkerEnvironment } from './env.js';

const originalEnvironment = { ...process.env };
afterEach(() => {
  process.env = { ...originalEnvironment };
});

test('the committed environment example starts the local mock worker', () => {
  process.env = dotenv.parse(
    readFileSync(new URL('../../../../.env.example', import.meta.url)),
  );
  const environment = loadWorkerEnvironment();
  expect(environment.WHATSAPP_PROVIDER).toBe('mock');
  expect(environment.OCR_PROVIDER).toBe('mock');
  expect(environment.STORAGE_PROVIDER).toBe('local');
});

test('per-client worker accepts empty unused UAZAPI variables from Compose', () => {
  process.env = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://test:test@localhost:5433/pacec_test',
    WHATSAPP_PROVIDER: 'per_client',
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    UAZAPI_BASE_URL: '',
    UAZAPI_TOKEN: '',
  };
  expect(loadWorkerEnvironment().WHATSAPP_PROVIDER).toBe('per_client');
  process.env.UAZAPI_BASE_URL = 'invalid-url';
  expect(() => loadWorkerEnvironment()).toThrow('UAZAPI_BASE_URL');
});

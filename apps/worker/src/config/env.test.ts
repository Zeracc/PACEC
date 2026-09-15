import { afterEach, expect, test } from 'bun:test';

import { loadWorkerEnvironment } from './env.js';

const originalEnvironment = { ...process.env };
afterEach(() => {
  process.env = { ...originalEnvironment };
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

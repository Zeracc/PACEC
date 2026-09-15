import { createHash } from 'node:crypto';

import { disconnectPrisma, WhatsAppInstanceRepository } from '@pacec/database';
import { afterAll, afterEach, beforeEach, expect, spyOn, test } from 'bun:test';

import { loadApiEnvironment } from '../config/env.js';
import { UazapiWebhookCredentialService } from './uazapi-webhook-credential.service.js';

const originalEnvironment = { ...process.env };
const secret = 'tenant-secret-abcdefghijkl';
const legacySecret = 'legacy-secret-abcdefghijkl';
let lookup: ReturnType<typeof spyOn>;
const service = new UazapiWebhookCredentialService();

beforeEach(() => {
  process.env = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://test:test@localhost:5433/pacec_test',
    JWT_SECRET: 'synthetic-jwt-secret-for-tests-only',
    WHATSAPP_PROVIDER: 'per_client',
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    UAZAPI_INSTANCE_ID: 'legacy-instance',
    UAZAPI_WEBHOOK_SECRET: legacySecret,
  };
  lookup = spyOn(
    WhatsAppInstanceRepository.prototype,
    'findActiveByProviderExternalId',
  );
});
afterEach(() => {
  lookup.mockRestore();
  process.env = { ...originalEnvironment };
});
afterAll(disconnectPrisma);

test('tenant secret cannot be replaced by another tenant or the global secret', async () => {
  lookup.mockResolvedValue({
    webhookSecretHash: createHash('sha256').update(secret).digest('hex'),
  });
  expect(await service.verify('tenant-instance', secret, false)).toBe(true);
  expect(await service.verify('tenant-instance', legacySecret, false)).toBe(
    false,
  );
  expect(
    await service.verify('tenant-instance', 'another-tenant-secret', false),
  ).toBe(false);
  expect(lookup).toHaveBeenCalledWith('UAZAPI', 'tenant-instance');
});

test('global fallback is restricted to its configured legacy instance', async () => {
  lookup.mockResolvedValue({ webhookSecretHash: null });
  expect(await service.verify('legacy-instance', legacySecret, false)).toBe(
    true,
  );
  expect(await service.verify('another-instance', legacySecret, false)).toBe(
    false,
  );
});

test('unknown or inactive instance fails closed', async () => {
  lookup.mockResolvedValue(null);
  expect(await service.verify('legacy-instance', legacySecret, true)).toBe(
    false,
  );
});

test('configured HMAC remains required even with a valid route secret', async () => {
  lookup.mockResolvedValue({ webhookSecretHash: null });
  process.env.UAZAPI_WEBHOOK_HMAC_SECRET = 'synthetic-hmac-secret-abcdefghijkl';
  expect(await service.verify('legacy-instance', legacySecret, false)).toBe(
    false,
  );
  expect(await service.verify('legacy-instance', legacySecret, true)).toBe(
    true,
  );
});

test('empty optional provider variables from Compose allow per-client startup', () => {
  for (const key of [
    'UAZAPI_BASE_URL',
    'UAZAPI_TOKEN',
    'UAZAPI_INSTANCE_ID',
    'UAZAPI_WEBHOOK_SECRET',
    'UAZAPI_WEBHOOK_HMAC_SECRET',
    'META_APP_SECRET',
    'META_WEBHOOK_VERIFY_TOKEN',
  ])
    process.env[key] = '';
  expect(loadApiEnvironment().WHATSAPP_PROVIDER).toBe('per_client');
  process.env.UAZAPI_BASE_URL = 'invalid-url';
  expect(() => loadApiEnvironment()).toThrow('UAZAPI_BASE_URL');
});

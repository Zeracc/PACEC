import { describe, expect, test } from 'bun:test';

import { safeRequestPath } from './request.middleware.js';

describe('request log path sanitization', () => {
  test('redacts the Uazapi webhook secret while preserving the instance id', () => {
    expect(
      safeRequestPath(
        '/webhooks/whatsapp/uazapi/instance-42/super-secret-webhook-token',
      ),
    ).toBe('/webhooks/whatsapp/uazapi/instance-42/[REDACTED]');
  });

  test('redacts a webhook path when it includes the public API prefix', () => {
    expect(
      safeRequestPath(
        '/api/webhooks/whatsapp/uazapi/instance-42/super-secret-webhook-token',
      ),
    ).toBe('/api/webhooks/whatsapp/uazapi/instance-42/[REDACTED]');
  });

  test('does not alter unrelated request paths', () => {
    expect(safeRequestPath('/auth/login')).toBe('/auth/login');
    expect(safeRequestPath('/conversations/123')).toBe('/conversations/123');
  });
});

import 'reflect-metadata';

import { createHmac } from 'node:crypto';

import type { NormalizedWebhookEvent } from '@pacec/contracts';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import type { Request } from 'express';

import { MetaWebhookController } from './meta-webhook.controller.js';
import type { WebhookIngestionService } from './webhook-ingestion.service.js';

const overrides = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://synthetic:synthetic@localhost:5433/test',
  JWT_SECRET: 'synthetic_jwt_secret_with_32_characters',
  WHATSAPP_PROVIDER: 'mock',
  META_APP_SECRET: 'synthetic_meta_app_secret',
  META_WEBHOOK_VERIFY_TOKEN: 'synthetic_meta_verify_token',
};
const previous: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const [key, value] of Object.entries(overrides)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
});
afterAll(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe('Meta webhook boundary', () => {
  const accepted: NormalizedWebhookEvent[] = [];
  const ingestion = {
    accept: async (_instance: string, event: NormalizedWebhookEvent) => {
      accepted.push(event);
      return { accepted: true };
    },
  } as unknown as WebhookIngestionService;
  const controller = new MetaWebhookController(ingestion);
  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: '99',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '123' },
              messages: [
                {
                  id: 'wamid.1',
                  from: '5511999999999',
                  timestamp: '1780000000',
                  type: 'text',
                  text: { body: 'Olá' },
                },
                {
                  id: 'wamid.2',
                  from: '5511999999999',
                  timestamp: '1780000001',
                  type: 'text',
                  text: { body: 'Oi' },
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = `sha256=${createHmac('sha256', overrides.META_APP_SECRET).update(rawBody).digest('hex')}`;
  test('verifies the subscription challenge only with the configured token', () => {
    expect(
      controller.verify(
        'subscribe',
        overrides.META_WEBHOOK_VERIFY_TOKEN,
        '123456',
      ),
    ).toBe('123456');
    expect(() => controller.verify('subscribe', 'wrong', '123456')).toThrow();
  });
  test('rejects unsigned payloads before ingestion, and accepts all signed events', async () => {
    await expect(
      controller.receive(payload, signature, {} as Request),
    ).rejects.toThrow('Invalid webhook signature');
    await expect(
      controller.receive(payload, 'sha256=invalid', { rawBody } as Request & {
        rawBody: Buffer;
      }),
    ).rejects.toThrow('Invalid webhook signature');
    expect(accepted).toHaveLength(0);
    expect(
      await controller.receive(payload, signature, { rawBody } as Request & {
        rawBody: Buffer;
      }),
    ).toEqual({ accepted: true });
    expect(accepted).toHaveLength(2);
    expect(accepted.map((event) => event.providerMessageId)).toEqual([
      'wamid.1',
      'wamid.2',
    ]);
  });
});

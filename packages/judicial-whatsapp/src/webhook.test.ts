import { createHmac } from 'node:crypto';

import type { JudicialMessagingStore } from '@pacec/judicial-store';
import { expect, test } from 'bun:test';

import { acceptJudicialWebhook, loadJudicialWhatsApp } from './index.js';

const env = {
  JURIDICO_ENABLE_WHATSAPP: 'true',
  JURIDICO_ORGANIZATION_ID: '00000000-0000-4000-8000-000000000001',
  JURIDICO_UAZAPI_INSTANCE_ID: 'legal',
  JURIDICO_UAZAPI_BASE_URL: 'https://synthetic.example.test',
  JURIDICO_UAZAPI_TOKEN: 'synthetic',
  JURIDICO_UAZAPI_WEBHOOK_SECRET: 'synthetic_secret_for_testing_000000000000',
};
const config = loadJudicialWhatsApp(env)!;
const payload = {
  event: 'messages',
  instance: { id: 'legal' },
  message: {
    id: 'in-1',
    chatid: '5511999990000@s.whatsapp.net',
    fromMe: false,
    text: 'CONSULTAR',
    senderName: 'Cliente de teste',
  },
};

test('webhook: trusted instance, secret, direct sender; reject groups, LID, echoes and injected instance', async () => {
  const accepted: unknown[] = [];
  const store = {
    accept: async (input: unknown) => {
      accepted.push(input);
      return { accepted: true };
    },
  } as unknown as JudicialMessagingStore;
  const input = {
    instance: 'legal',
    secret: env.JURIDICO_UAZAPI_WEBHOOK_SECRET,
    payload,
  };
  await expect(
    acceptJudicialWebhook(config, store, { ...input, secret: 'wrong' }),
  ).rejects.toThrow('UNAUTHORIZED');
  await expect(
    acceptJudicialWebhook(config, store, { ...input, instance: 'accounting' }),
  ).rejects.toThrow('UNAUTHORIZED');
  await expect(
    acceptJudicialWebhook(config, store, {
      ...input,
      payload: { ...payload, instance: { id: 'accounting' } },
    }),
  ).rejects.toThrow('UNAUTHORIZED');
  for (const chatid of [
    '5511999990000@g.us',
    '5511999990000@lid',
    'status@broadcast',
  ])
    await acceptJudicialWebhook(config, store, {
      ...input,
      payload: { ...payload, message: { ...payload.message, chatid } },
    });
  await acceptJudicialWebhook(config, store, {
    ...input,
    payload: { ...payload, message: { ...payload.message, fromMe: true } },
  });
  expect(accepted).toHaveLength(0);
  await acceptJudicialWebhook(config, store, input);
  expect(accepted).toEqual([
    {
      organizationId: env.JURIDICO_ORGANIZATION_ID,
      instanceId: 'legal',
      externalId: 'in-1',
      phone: '+5511999990000',
      name: 'Cliente de teste',
      text: 'CONSULTAR',
    },
  ]);
});

test('webhook: HMAC is verified against raw body, not trusted proxy markers', async () => {
  const hmac = 'synthetic_hmac_secret_000000000000000';
  const secured = loadJudicialWhatsApp({
    ...env,
    JURIDICO_UAZAPI_HMAC_SECRET: hmac,
  })!;
  const rawBody = Buffer.from(JSON.stringify(payload));
  const input = {
    instance: 'legal',
    secret: env.JURIDICO_UAZAPI_WEBHOOK_SECRET,
    payload,
    rawBody,
  };
  const store = {
    accept: async () => ({ accepted: true }),
  } as unknown as JudicialMessagingStore;
  await expect(acceptJudicialWebhook(secured, store, input)).rejects.toThrow(
    'UNAUTHORIZED',
  );
  const signature = createHmac('sha256', hmac).update(rawBody).digest('hex');
  expect(
    await acceptJudicialWebhook(secured, store, { ...input, signature }),
  ).toEqual({ accepted: true });
  await expect(
    acceptJudicialWebhook(secured, store, {
      ...input,
      signature,
      rawBody: Buffer.from('{}'),
    }),
  ).rejects.toThrow('UNAUTHORIZED');
});

test('configuration: disabled by default and cannot borrow accounting credentials', () => {
  expect(loadJudicialWhatsApp({})).toBeNull();
  expect(() =>
    loadJudicialWhatsApp({
      JURIDICO_ENABLE_WHATSAPP: 'true',
      UAZAPI_TOKEN: 'accounting',
    }),
  ).toThrow('CONFIGURATION_INVALID');
});

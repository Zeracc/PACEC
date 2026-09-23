import { createHash, createHmac } from 'node:crypto';

import { encryptSecret } from '@pacec/config/secret-crypto';
import type { JudicialMessagingStore } from '@pacec/judicial-store';
import { normalizeMetaWebhooks } from '@pacec/whatsapp';
import { expect, test } from 'bun:test';

import {
  acceptJudicialMetaEvent,
  acceptJudicialMetaWebhook,
  acceptJudicialWebhook,
  JudicialDeliveryProcessor,
  type JudicialMetaConfig,
  type JudicialUazapiConfig,
  loadJudicialWhatsAppEnvironment,
  resolveJudicialWhatsApp,
} from './index.js';

const encryptionKey = Buffer.alloc(32, 7).toString('base64');
const env = {
  JURIDICO_ENABLE_WHATSAPP: 'true',
  ENCRYPTION_KEY: encryptionKey,
  UAZAPI_BASE_URL: 'https://synthetic.example.test',
};
const routeSecret = 'synthetic_secret_for_testing_000000000000';
const organizationId = '00000000-0000-4000-8000-000000000001';
const uazapiInstance = {
  organizationId,
  provider: 'UAZAPI' as const,
  externalInstanceId: 'legal',
  accessTokenEncrypted: encryptSecret('synthetic', encryptionKey),
  webhookSecretHash: createHash('sha256').update(routeSecret).digest('hex'),
  uazapiBaseUrl: 'https://synthetic.example.test',
  metaWabaId: null,
  metaApiVersion: null,
  metaJudicialTemplateName: null,
  metaJudicialTemplateLanguage: null,
};
const config = resolveJudicialWhatsApp(
  loadJudicialWhatsAppEnvironment(env)!,
  uazapiInstance,
) as JudicialUazapiConfig;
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
    secret: routeSecret,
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
      organizationId,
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
  const securedEnvironment = loadJudicialWhatsAppEnvironment({
    ...env,
    UAZAPI_WEBHOOK_HMAC_SECRET: hmac,
  })!;
  const secured = resolveJudicialWhatsApp(
    securedEnvironment,
    uazapiInstance,
  ) as JudicialUazapiConfig;
  const rawBody = Buffer.from(JSON.stringify(payload));
  const input = {
    instance: 'legal',
    secret: routeSecret,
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

test('configuration: disabled by default and requires the shared encryption key', () => {
  expect(loadJudicialWhatsAppEnvironment({})).toBeNull();
  expect(() =>
    loadJudicialWhatsAppEnvironment({
      JURIDICO_ENABLE_WHATSAPP: 'true',
    }),
  ).toThrow('CONFIGURATION_INVALID');
  expect(
    loadJudicialWhatsAppEnvironment({
      JURIDICO_ENABLE_WHATSAPP: 'true',
      ENCRYPTION_KEY: encryptionKey,
      META_APP_SECRET: '',
      META_WEBHOOK_VERIFY_TOKEN: '',
      UAZAPI_BASE_URL: '',
      UAZAPI_WEBHOOK_HMAC_SECRET: '',
    }),
  ).toEqual({ encryptionKey });
});

test('Meta Cloud: resolves the office credentials and accepts a signed inbound message', async () => {
  const metaEnv = {
    JURIDICO_ENABLE_WHATSAPP: 'true',
    ENCRYPTION_KEY: encryptionKey,
    META_APP_SECRET: 'synthetic-meta-app-secret',
    META_WEBHOOK_VERIFY_TOKEN: 'synthetic-meta-verify-token',
  };
  const config = resolveJudicialWhatsApp(
    loadJudicialWhatsAppEnvironment(metaEnv)!,
    {
      organizationId,
      provider: 'META_CLOUD',
      externalInstanceId: '1234567890',
      accessTokenEncrypted: encryptSecret(
        'synthetic-meta-access-token',
        encryptionKey,
      ),
      webhookSecretHash: null,
      uazapiBaseUrl: null,
      metaWabaId: '9876543210',
      metaApiVersion: 'v25.0',
      metaJudicialTemplateName: null,
      metaJudicialTemplateLanguage: null,
    },
  ) as JudicialMetaConfig;
  expect(config.providerKind).toBe('META_CLOUD');
  const accepted: unknown[] = [];
  const statuses: unknown[] = [];
  const store = {
    accept: async (input: unknown) => {
      accepted.push(input);
      return { accepted: true };
    },
    updateDeliveryStatus: async (...input: unknown[]) => {
      statuses.push(input);
      return { updated: true };
    },
  } as unknown as JudicialMessagingStore;
  const payload = {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-1',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '1234567890' },
              contacts: [
                { wa_id: '5511999990000', profile: { name: 'Maria' } },
              ],
              messages: [
                {
                  id: 'wamid.judicial-1',
                  from: '5511999990000',
                  timestamp: '1789430400',
                  type: 'text',
                  text: { body: 'CONSULTAR' },
                },
              ],
              statuses: [
                {
                  id: 'wamid.outbound-1',
                  status: 'delivered',
                  timestamp: '1789430401',
                  recipient_id: '5511999990000',
                },
                // A Meta aceita e só depois avisa que não entregou, com o
                // motivo. O código precisa chegar ao painel: sem ele a falha
                // fica sem causa (homologação, cenário 16).
                {
                  id: 'wamid.outbound-2',
                  status: 'failed',
                  timestamp: '1789430402',
                  recipient_id: '5511999990000',
                  errors: [{ code: 131026, title: 'Message undeliverable' }],
                },
              ],
            },
          },
        ],
      },
    ],
  };
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = `sha256=${createHmac('sha256', metaEnv.META_APP_SECRET).update(rawBody).digest('hex')}`;
  expect(
    await acceptJudicialMetaWebhook(config, store, {
      payload,
      rawBody,
      signature,
    }),
  ).toEqual({ accepted: true, events: 1 });
  expect(accepted).toEqual([
    {
      organizationId,
      instanceId: '1234567890',
      externalId: 'wamid.judicial-1',
      phone: '+5511999990000',
      name: 'Maria',
      text: 'CONSULTAR',
    },
  ]);
  expect(statuses).toEqual([
    [organizationId, '1234567890', 'wamid.outbound-1', 'DELIVERED', undefined],
    [organizationId, '1234567890', 'wamid.outbound-2', 'FAILED', '131026'],
  ]);
  await expect(
    acceptJudicialMetaWebhook(config, store, {
      payload,
      rawBody,
      signature: 'sha256=' + '0'.repeat(64),
    }),
  ).rejects.toThrow('JUDICIAL_WEBHOOK_UNAUTHORIZED');
});

test('Meta Cloud: uses an approved utility template outside the 24 hour window', async () => {
  const calls: unknown[] = [];
  const provider = {
    sendText: async (input: unknown) => {
      calls.push(['text', input]);
      return { providerMessageId: 'text' };
    },
    listTemplates: async () => [
      {
        id: 'template-1',
        name: 'judicial_update',
        language: 'pt_BR',
        status: 'APPROVED',
        category: 'UTILITY',
      },
    ],
    sendTemplate: async (input: unknown) => {
      calls.push(['template', input]);
      return { providerMessageId: 'template' };
    },
  };
  const config = {
    providerKind: 'META_CLOUD',
    organizationId,
    instanceId: '1234567890',
    verifyToken: 'verify',
    appSecret: 'secret',
    wabaId: '9876543210',
    fallbackTemplateName: 'judicial_update',
    fallbackTemplateLanguage: 'pt_BR',
    provider,
  } as unknown as JudicialMetaConfig;
  const store = {
    dispatchOne: async (
      _organizationId: string,
      _instanceId: string,
      send: (input: {
        organizationId: string;
        recipientPhone: string;
        text: string;
        clientMessageId: string;
        receivedAt: Date;
      }) => Promise<unknown>,
    ) =>
      send({
        organizationId,
        recipientPhone: '+5511999990000',
        text: 'Seu processo foi atualizado.',
        clientMessageId: 'delivery-1',
        receivedAt: new Date(Date.now() - 25 * 60 * 60 * 1_000),
      }),
  } as unknown as JudicialMessagingStore;
  await new JudicialDeliveryProcessor(store, config).tick();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject([
    'template',
    {
      name: 'judicial_update',
      language: 'pt_BR',
      components: [
        {
          type: 'body',
          parameters: [{ type: 'text', text: 'Seu processo foi atualizado.' }],
        },
      ],
    },
  ]);
});

test('Meta Cloud: menu button replies reach the store with their stable id', async () => {
  const accepted: unknown[] = [];
  const store = {
    accept: async (input: unknown) => {
      accepted.push(input);
      return { accepted: true };
    },
  } as unknown as JudicialMessagingStore;
  const [event] = normalizeMetaWebhooks({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-1',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '1234567890' },
              messages: [
                {
                  id: 'wamid.button-1',
                  from: '5511999990000',
                  timestamp: '1789430400',
                  type: 'interactive',
                  interactive: {
                    button_reply: {
                      id: 'judicial:team',
                      title: 'Falar com a equipe',
                    },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  await acceptJudicialMetaEvent(
    { organizationId, instanceId: '1234567890' } as JudicialMetaConfig,
    store,
    event!,
  );
  expect(accepted).toEqual([
    {
      organizationId,
      instanceId: '1234567890',
      externalId: 'wamid.button-1',
      phone: '+5511999990000',
      text: 'Falar com a equipe',
      selectionId: 'judicial:team',
    },
  ]);
});

test('delivery: the office menu is sent as reply buttons inside the 24 hour window', async () => {
  const calls: unknown[] = [];
  const provider = {
    sendText: async () => {
      throw new Error('menu must not degrade to plain text');
    },
    sendChoice: async (input: unknown) => {
      calls.push(input);
      return { providerMessageId: 'menu' };
    },
  };
  const config = {
    providerKind: 'META_CLOUD',
    organizationId,
    instanceId: '1234567890',
    provider,
  } as unknown as JudicialMetaConfig;
  const interactive = {
    footer: 'Envie SAIR para não receber mensagens.',
    options: [
      { id: 'judicial:query', title: 'Consultar processo' },
      { id: 'judicial:team', title: 'Falar com a equipe' },
    ],
  };
  const store = {
    dispatchOne: async (
      _organizationId: string,
      _instanceId: string,
      send: (input: Record<string, unknown>) => Promise<unknown>,
    ) =>
      send({
        organizationId,
        recipientPhone: '+5511999990000',
        text: 'Olá! Você está falando com Escritório.',
        clientMessageId: 'delivery-menu',
        receivedAt: new Date(),
        interactive,
      }),
  } as unknown as JudicialMessagingStore;
  await new JudicialDeliveryProcessor(store, config).tick();
  expect(calls).toEqual([
    {
      organizationId,
      recipientPhone: '+5511999990000',
      body: 'Olá! Você está falando com Escritório.',
      options: interactive.options,
      presentation: 'button',
      footer: interactive.footer,
      clientMessageId: 'delivery-menu',
    },
  ]);
});

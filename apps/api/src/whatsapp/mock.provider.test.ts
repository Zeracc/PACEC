import { describe, expect, test } from 'bun:test';

import { MockWhatsAppProvider } from './mock.provider.js';
import { UazapiHttpClient } from './uazapi.http-client.js';
import { UazapiWhatsAppProvider } from './uazapi.provider.js';
import { selectWhatsAppProvider } from './whatsapp.module.js';

const provider = new MockWhatsAppProvider('test-webhook-secret');

describe('MockWhatsAppProvider contract', () => {
  test('sends normalized text and media results', async () => {
    const text = await provider.sendText({
      organizationId: 'organization-id',
      recipientPhone: '+5511999999999',
      text: 'Olá',
    });
    const media = await provider.sendMedia({
      organizationId: 'organization-id',
      recipientPhone: '+5511999999999',
      mediaUrl: 'https://files.example.test/document.pdf',
      mimeType: 'application/pdf',
    });

    expect(text.providerMessageId).toStartWith('mock-');
    expect(media.providerMessageId).toStartWith('mock-');
  });

  test('normalizes and verifies mock webhooks', async () => {
    const event = await provider.normalizeWebhook({
      eventId: 'event-1',
      type: 'message.received',
      senderPhone: '+5511988888888',
      providerMessageId: 'message-1',
      text: 'Preciso de contabilidade.',
    });

    expect(event.provider).toBe('mock');
    expect(event.externalEventId).toBe('event-1');
    expect(
      await provider.verifyWebhook({ signature: 'test-webhook-secret' }),
    ).toBe(true);
    expect(await provider.verifyWebhook({ signature: 'invalid' })).toBe(false);
  });

  test('selects the configured provider without exposing vendor details', () => {
    const uazapiProvider = new UazapiWhatsAppProvider(
      new UazapiHttpClient({
        baseUrl: 'http://localhost:9999',
        token: 'test-uazapi-token',
        timeoutMs: 1_000,
        maxRetries: 0,
      }),
      { instanceId: 'instance-1', webhookSecret: 'test-webhook-secret' },
    );

    expect(selectWhatsAppProvider('mock', provider, uazapiProvider)).toBe(
      provider,
    );
  });
});

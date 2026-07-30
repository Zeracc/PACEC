import { afterEach, describe, expect, test } from 'bun:test';

import { UazapiHttpClient } from './uazapi.http-client.js';
import { UazapiWhatsAppProvider } from './uazapi.provider.js';
import { UazapiWebhookController } from './uazapi-webhook.controller.js';
import type { WebhookIngestionService } from './webhook-ingestion.service.js';

const runningServers: Array<{
  stop: (closeActiveConnections?: boolean) => void;
}> = [];

afterEach(() => {
  for (const server of runningServers.splice(0)) server.stop(true);
});

function createProvider(baseUrl: string, maxRetries = 0) {
  return new UazapiWhatsAppProvider(
    new UazapiHttpClient({
      baseUrl,
      token: 'uazapi-test-token-that-must-not-be-logged',
      timeoutMs: 1_000,
      maxRetries,
    }),
    {
      instanceId: 'uazapi-instance-42',
      webhookSecret: 'webhook-secret-for-uazapi-tests',
    },
  );
}

describe('UazapiWhatsAppProvider integration', () => {
  test('sends text with the Uazapi endpoint and normalizes its identifier', async () => {
    let receivedToken = '';
    let receivedBody: unknown;
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        expect(new URL(request.url).pathname).toBe('/send/text');
        receivedToken = request.headers.get('token') ?? '';
        receivedBody = await request.json();
        return Response.json({ messageid: 'uazapi-message-123' });
      },
    });
    runningServers.push(server);

    const result = await createProvider(server.url.toString()).sendText({
      organizationId: 'organization-1',
      recipientPhone: '5511999999999',
      text: 'OlÃ¡',
      clientMessageId: 'outbox-1',
    });

    expect(receivedToken).toBe('uazapi-test-token-that-must-not-be-logged');
    expect(receivedBody).toEqual({ number: '5511999999999', text: 'OlÃ¡' });
    expect(result.providerMessageId).toBe('uazapi-message-123');
  });

  test('retries only a recoverable upstream failure', async () => {
    let attempts = 0;
    const server = Bun.serve({
      port: 0,
      fetch: () => {
        attempts += 1;
        if (attempts === 1) return new Response('temporary', { status: 503 });
        return Response.json({ id: 'uazapi-message-after-retry' });
      },
    });
    runningServers.push(server);

    const result = await createProvider(server.url.toString(), 1).sendText({
      organizationId: 'organization-1',
      recipientPhone: '5511999999999',
      text: 'OlÃ¡ novamente',
    });

    expect(attempts).toBe(2);
    expect(result.providerMessageId).toBe('uazapi-message-after-retry');
  });

  test('does not retry an authentication failure', async () => {
    let attempts = 0;
    const server = Bun.serve({
      port: 0,
      fetch: () => {
        attempts += 1;
        return new Response('unauthorized', { status: 401 });
      },
    });
    runningServers.push(server);

    await expect(
      createProvider(server.url.toString(), 2).sendText({
        organizationId: 'organization-1',
        recipientPhone: '5511999999999',
        text: 'OlÃ¡',
      }),
    ).rejects.toMatchObject({
      code: 'UAZAPI_UNAUTHORIZED',
      retryable: false,
    });
    expect(attempts).toBe(1);
  });

  test('normalizes Uazapi messages webhook and validates the local secret', async () => {
    const provider = createProvider('http://localhost:9999');
    const event = await provider.normalizeWebhook({
      event: 'messages',
      instance: { id: 'external-instance-123' },
      message: {
        chatid: '5511999999999@s.whatsapp.net',
        id: '5511999999999:3A123',
        messageid: '3A123',
        messageTimestamp: 1_784_000_000_000,
        text: 'Preciso abrir uma empresa',
      },
    });

    expect(event).toMatchObject({
      provider: 'uazapi',
      providerInstanceId: 'external-instance-123',
      externalEventId: 'external-instance-123:messages:3A123',
      type: 'message.received',
      senderPhone: '5511999999999',
      providerMessageId: '3A123',
    });
    expect(
      await provider.verifyWebhook({
        signature: 'webhook-secret-for-uazapi-tests',
      }),
    ).toBe(true);
  });

  test('normalizes the EventType payload delivered by Uazapi v2.1', async () => {
    const event = await createProvider(
      'http://localhost:9999',
    ).normalizeWebhook({
      BaseUrl: 'https://free.uazapi.com',
      EventType: 'messages',
      instanceName: 'pilot-instance',
      message: {
        chatid: '5511988887777@s.whatsapp.net',
        content: 'Quero conhecer os serviços',
        fromMe: false,
        id: 'internal-message-row',
        messageTimestamp: 1_784_000_000_000,
        messageType: 'Conversation',
        messageid: 'provider-message-v21',
        senderName: 'Contato piloto',
        type: 'text',
        wasSentByApi: false,
      },
    });

    expect(event).toMatchObject({
      provider: 'uazapi',
      providerInstanceId: 'uazapi-instance-42',
      externalEventId: 'uazapi-instance-42:messages:provider-message-v21',
      type: 'message.received',
      senderPhone: '5511988887777',
      providerMessageId: 'provider-message-v21',
      text: 'Quero conhecer os serviços',
      senderName: 'Contato piloto',
    });
  });

  test('normalizes the nested messages_update payload delivered by Uazapi v2.1', async () => {
    const event = await createProvider(
      'http://localhost:9999',
    ).normalizeWebhook({
      EventType: 'messages_update',
      event: {
        Chat: '5511988887777@s.whatsapp.net',
        IsFromMe: false,
        MessageIDs: ['provider-message-status-v21'],
        Sender: '5511988887777@s.whatsapp.net',
        Timestamp: 1_785_376_325,
        Type: 'Delivered',
        chatid: '5511988887777@s.whatsapp.net',
      },
      instanceName: 'pilot-instance',
      state: 'delivered',
    });

    expect(event).toMatchObject({
      provider: 'uazapi',
      providerInstanceId: 'uazapi-instance-42',
      externalEventId:
        'uazapi-instance-42:messages_update:provider-message-status-v21',
      type: 'message.delivered',
      senderPhone: '5511988887777',
      providerMessageId: 'provider-message-status-v21',
    });
    expect(event.occurredAt.getUTCFullYear()).toBeGreaterThan(2020);
  });

  test('accepts a valid incoming webhook through the receiver route controller', async () => {
    const ingestion = {
      accept: async (
        _instanceId: string,
        event: { externalEventId: string },
      ) => ({
        accepted: true,
        duplicate: false,
        externalEventId: event.externalEventId,
      }),
    } as unknown as WebhookIngestionService;
    const controller = new UazapiWebhookController(
      createProvider('http://localhost:9999'),
      ingestion,
    );
    const response = await controller.receive(
      {
        event: 'messages',
        instance: { id: 'uazapi-instance-42' },
        message: {
          chatid: '5511999999999@s.whatsapp.net',
          messageid: 'message-accepted-by-controller',
        },
      },
      'uazapi-instance-42',
      'webhook-secret-for-uazapi-tests',
    );
    expect(response).toMatchObject({
      accepted: true,
      externalEventId:
        'uazapi-instance-42:messages:message-accepted-by-controller',
    });
  });
});

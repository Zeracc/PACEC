import { createHash, createHmac } from 'node:crypto';

import {
  isUazapiError,
  UazapiHttpClient,
  UazapiWhatsAppProvider,
} from '@pacec/whatsapp';
import { afterEach, describe, expect, test } from 'bun:test';

import type { SecurityNotifier } from '../platform/security-notifier.js';
import { UazapiWebhookController } from './uazapi-webhook.controller.js';
import {
  type UazapiWebhookCredentialService,
  verifyUazapiWebhookRouteSecret,
} from './uazapi-webhook-credential.service.js';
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
  test('validates an instance-specific webhook secret by hash', () => {
    const hash = createHash('sha256')
      .update('tenant-specific-webhook-secret')
      .digest('hex');
    expect(
      verifyUazapiWebhookRouteSecret('tenant-specific-webhook-secret', hash),
    ).toBe(true);
    expect(verifyUazapiWebhookRouteSecret('another-secret', hash)).toBe(false);
  });

  test('recognizes a provider error across package/runtime boundaries', () => {
    expect(
      isUazapiError({
        name: 'UazapiError',
        message: 'Credentials rejected.',
        code: 'UAZAPI_UNAUTHORIZED',
        retryable: false,
        status: 401,
      }),
    ).toBe(true);
  });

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

  test('sends a clickable service menu using buttons or a list', async () => {
    const requests: unknown[] = [];
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        expect(new URL(request.url).pathname).toBe('/send/menu');
        requests.push(await request.json());
        return Response.json({ id: `menu-${requests.length}` });
      },
    });
    runningServers.push(server);
    const provider = createProvider(server.url.toString());

    await provider.sendChoice({
      organizationId: 'organization-1',
      recipientPhone: '5511999999999',
      body: 'Como podemos ajudar?',
      options: [
        { id: 'service:opening', title: 'Abertura de empresa' },
        { id: 'service:accounting', title: 'Contabilidade mensal' },
      ],
      presentation: 'auto',
      footer: 'Você também pode responder com o número.',
    });
    await provider.sendChoice({
      organizationId: 'organization-1',
      recipientPhone: '5511999999999',
      body: 'Escolha um serviço:',
      options: [
        {
          id: 'service:one',
          title: 'Serviço 1',
          description: 'Descrição 1',
        },
        { id: 'service:two', title: 'Serviço 2' },
        { id: 'service:three', title: 'Serviço 3' },
        { id: 'service:four', title: 'Serviço 4' },
      ],
      presentation: 'auto',
      listButton: 'Ver serviços',
    });

    expect(requests).toEqual([
      {
        number: '5511999999999',
        type: 'button',
        text: 'Como podemos ajudar?',
        choices: [
          'Abertura de empresa|service:opening',
          'Contabilidade mensal|service:accounting',
        ],
        footerText: 'Você também pode responder com o número.',
      },
      {
        number: '5511999999999',
        type: 'list',
        text: 'Escolha um serviço:',
        choices: [
          '[Opções]',
          'Serviço 1|service:one|Descrição 1',
          'Serviço 2|service:two',
          'Serviço 3|service:three',
          'Serviço 4|service:four',
        ],
        listButton: 'Ver serviços',
      },
    ]);
  });

  test('falls back to text when the interactive menu endpoint fails', async () => {
    const requests: Array<{
      path: string;
      body: unknown;
      idempotency: string;
    }> = [];
    const server = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const path = new URL(request.url).pathname;
        requests.push({
          path,
          body: await request.json(),
          idempotency: request.headers.get('x-idempotency-key') ?? '',
        });
        if (path === '/send/menu') {
          return new Response('interactive menu unavailable', { status: 500 });
        }
        return Response.json({ id: `fallback-${requests.length}` });
      },
    });
    runningServers.push(server);
    const provider = createProvider(server.url.toString());

    const result = await provider.sendChoice({
      organizationId: 'organization-1',
      recipientPhone: '5511999999999',
      body: 'Escolha um serviço:',
      options: [
        { id: 'service:opening', title: 'Abertura de empresa' },
        { id: 'service:accounting', title: 'Contabilidade mensal' },
      ],
      presentation: 'auto',
      footer: 'Responda com o número ou nome.',
      clientMessageId: 'choice-fallback-1',
    });

    expect(result.providerMessageId).toBe('fallback-2');
    expect(requests).toEqual([
      {
        path: '/send/menu',
        body: {
          number: '5511999999999',
          type: 'button',
          text: 'Escolha um serviço:',
          choices: [
            'Abertura de empresa|service:opening',
            'Contabilidade mensal|service:accounting',
          ],
          footerText: 'Responda com o número ou nome.',
        },
        idempotency: 'choice-fallback-1',
      },
      {
        path: '/send/text',
        body: {
          number: '5511999999999',
          text: [
            'Escolha um serviço:',
            '',
            '1. Abertura de empresa',
            '2. Contabilidade mensal',
            '',
            'Responda com o número ou nome.',
          ].join('\n'),
        },
        idempotency: 'choice-fallback-1:text-fallback',
      },
    ]);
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

  test('validates Uazapi HMAC against the exact raw request body', async () => {
    const rawBody = Buffer.from('{"event":"messages","message":{"id":"1"}}');
    const hmacSecret = 'uazapi-hmac-secret-with-at-least-32-bytes';
    const provider = new UazapiWhatsAppProvider(
      new UazapiHttpClient({
        baseUrl: 'http://localhost:9999',
        token: 'uazapi-test-token-that-must-not-be-logged',
        timeoutMs: 1_000,
        maxRetries: 0,
      }),
      {
        instanceId: 'uazapi-instance-42',
        webhookSecret: 'webhook-secret-for-uazapi-tests',
        webhookHmacSecret: hmacSecret,
      },
    );
    const signature = createHmac('sha256', hmacSecret)
      .update(rawBody)
      .digest('hex');

    expect(
      await provider.verifyWebhook({
        signature: `sha256=${signature}`,
        rawBody,
      }),
    ).toBe(true);
    expect(
      await provider.verifyWebhook({
        signature,
        rawBody: Buffer.from(`${rawBody.toString()} `),
      }),
    ).toBe(false);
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

  test('normalizes a selected button as a stable domain choice', async () => {
    const event = await createProvider(
      'http://localhost:9999',
    ).normalizeWebhook({
      EventType: 'messages',
      message: {
        chatid: '5511988887777@s.whatsapp.net',
        fromMe: false,
        messageid: 'provider-choice-v21',
        messageTimestamp: 1_784_000_000_000,
        text: 'Abertura de empresa',
        buttonOrListid: 'service:opening',
        convertOptions: 'Abertura de empresa|service:opening',
      },
    });

    expect(event).toMatchObject({
      type: 'message.received',
      selection: {
        id: 'service:opening',
        title: 'Abertura de empresa',
      },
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
      { alert: async () => undefined } as unknown as SecurityNotifier,
      {
        verify: async () => true,
      } as unknown as UazapiWebhookCredentialService,
    );
    const response = await controller.receive(
      {
        event: 'messages',
        message: {
          chatid: '5511999999999@s.whatsapp.net',
          messageid: 'message-accepted-by-controller',
        },
      },
      'tenant-instance-from-route',
      'webhook-secret-for-uazapi-tests',
    );
    expect(response).toMatchObject({
      accepted: true,
      externalEventId:
        'tenant-instance-from-route:messages:message-accepted-by-controller',
    });
  });
});

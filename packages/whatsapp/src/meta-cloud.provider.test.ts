import { createHmac } from 'node:crypto';

import { describe, expect, test } from 'bun:test';

import {
  MetaCloudWhatsAppProvider,
  normalizeMetaWebhooks,
  verifyMetaWebhook,
} from './meta-cloud.provider.js';

const options = {
  phoneNumberId: '12345',
  accessToken: 'synthetic-token',
  apiVersion: 'v25.0',
};
const request = {
  organizationId: 'org',
  recipientPhone: '5511999999999',
  clientMessageId: 'client-id',
};

test('Meta Cloud adapter normalizes an E.164 recipient before sending', async () => {
  let body: { to?: string } = {};
  const client = provider(async (_url, init) => {
    body = JSON.parse(String(init?.body));
    return Response.json({ messages: [{ id: 'wamid.normalized' }] });
  });
  await client.sendText({
    ...request,
    recipientPhone: '+5511999999999',
    text: 'Olá',
  });
  expect(body.to).toBe('5511999999999');
});
function provider(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
) {
  return new MetaCloudWhatsAppProvider({
    ...options,
    fetch: handler as typeof fetch,
  });
}
const envelope = (value: unknown) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'waba', changes: [{ field: 'messages', value }] }],
});

describe('Meta Cloud adapter', () => {
  test('requires HMAC-SHA256 of the exact bytes, including whitespace', () => {
    const bytes = Buffer.from('{ "entry": [] }');
    const secret = 'synthetic-secret';
    const signature = `sha256=${createHmac('sha256', secret).update(bytes).digest('hex')}`;
    expect(verifyMetaWebhook(bytes, signature, secret)).toBe(true);
    expect(
      verifyMetaWebhook(Buffer.from('{"entry":[]}'), signature, secret),
    ).toBe(false);
    expect(verifyMetaWebhook(bytes, 'sha256=abc', secret)).toBe(false);
    expect(verifyMetaWebhook(bytes, signature, '')).toBe(false);
  });

  test('expands a batch, preserves selections, media IDs and independent statuses', () => {
    const messages = [
      {
        id: 'wamid.1',
        from: '5511999999999',
        timestamp: '1780000000',
        type: 'interactive',
        interactive: { button_reply: { id: 'yes', title: 'Sim' } },
      },
      {
        id: 'wamid.2',
        from: '5511999999999',
        timestamp: '1780000001',
        type: 'interactive',
        interactive: { list_reply: { id: 'item', title: 'Item' } },
      },
      {
        id: 'wamid.3',
        from: '5511999999999',
        timestamp: '1780000002',
        type: 'document',
        document: {
          id: 'media-id',
          mime_type: 'application/pdf',
          filename: 'test.pdf',
        },
      },
      {
        id: 'wamid.4',
        from: '5511999999999',
        timestamp: '1780000003',
        type: 'button',
        button: { payload: 'stop', text: 'Parar' },
      },
    ];
    const statuses = ['sent', 'delivered', 'read', 'failed'].map((status) => ({
      id: 'wamid.out',
      status,
      timestamp: '1780000000',
      recipient_id: '5511999999999',
      biz_opaque_callback_data: 'client-id',
    }));
    const events = normalizeMetaWebhooks(
      envelope({ metadata: { phone_number_id: '12345' }, messages, statuses }),
    );
    expect(events).toHaveLength(8);
    expect(new Set(events.map((event) => event.externalEventId)).size).toBe(8);
    expect(events[0]?.selection?.id).toBe('yes');
    expect(events[1]?.selection?.id).toBe('item');
    expect(events[2]?.media).toMatchObject({
      id: 'media-id',
      mimeType: 'application/pdf',
    });
    expect(events[3]?.selection?.id).toBe('stop');
    expect(events[4]?.clientMessageId).toBe('client-id');
    expect(events[0]?.occurredAt.getTime()).toBe(1780000000000);
    expect(
      normalizeMetaWebhooks(
        envelope({
          metadata: { phone_number_id: '12345' },
          messages: [messages[0]],
        }),
      )[0]?.externalEventId,
    ).toBe(events[0]?.externalEventId);
  });

  test('sends official payloads with bearer token and keeps wamid', async () => {
    const calls: Record<string, unknown>[] = [];
    const api = provider(async (url, init) => {
      expect(url).toBe('https://graph.facebook.com/v25.0/12345/messages');
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer synthetic-token',
      });
      calls.push(JSON.parse(String(init?.body)));
      return Response.json({ messages: [{ id: 'wamid.result' }] });
    });
    expect(
      (await api.sendText({ ...request, text: 'Olá' })).providerMessageId,
    ).toBe('wamid.result');
    await api.sendTemplate({ ...request, name: 'approved', language: 'pt_BR' });
    await api.sendChoice({
      ...request,
      body: 'Escolha',
      options: [{ id: 'yes', title: 'Sim' }],
    });
    expect(calls[0]).toMatchObject({
      messaging_product: 'whatsapp',
      type: 'text',
      biz_opaque_callback_data: 'client-id',
    });
    expect(calls[1]).toMatchObject({
      type: 'template',
      template: { name: 'approved', language: { code: 'pt_BR' } },
    });
    expect(calls[2]).toMatchObject({ interactive: { type: 'button' } });
  });

  test('returns rate-limit delay to the durable outbox, without internal resend', async () => {
    let calls = 0;
    const api = provider(async () => {
      calls++;
      return Response.json(
        { error: { code: 130429 } },
        { status: 429, headers: { 'Retry-After': '60' } },
      );
    });
    await expect(
      api.sendText({ ...request, text: 'Hi' }),
    ).rejects.toMatchObject({
      code: 'META_130429',
      retryable: true,
      retryAfterMs: 60000,
    });
    expect(calls).toBe(1);
  });

  test('does not retry an ambiguous POST or leak credentials in errors', async () => {
    const api = provider(async () => {
      throw new Error('synthetic-token');
    });
    await expect(
      api.sendText({ ...request, text: 'Hi' }),
    ).rejects.toMatchObject({
      code: 'META_DELIVERY_UNCERTAIN',
      retryable: false,
      message: 'META_DELIVERY_UNCERTAIN',
    });
  });

  test('paginates templates using cursors on the configured Graph origin', async () => {
    const calls: string[] = [];
    const api = provider(async (url) => {
      calls.push(url);
      return Response.json(
        calls.length === 1
          ? {
              data: [{ id: 'one' }],
              paging: {
                next: 'https://untrusted.invalid',
                cursors: { after: 'next cursor' },
              },
            }
          : { data: [{ id: 'two' }] },
      );
    });
    expect(await api.listTemplates('987')).toHaveLength(2);
    expect(calls[1]).toContain(
      'https://graph.facebook.com/v25.0/987/message_templates',
    );
    expect(calls[1]).toContain('after=next%20cursor');
  });

  test('refreshes expired media URLs and authenticates the binary download', async () => {
    let metadata = 0;
    const api = provider(async (url, init) => {
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer synthetic-token',
      });
      if (String(url).includes('graph.facebook.com'))
        return Response.json({
          url: `https://lookaside.fbsbx.com/media?attempt=${++metadata}`,
          mime_type: 'application/pdf',
        });
      return metadata === 1
        ? new Response('', { status: 404 })
        : new Response('PDF');
    });
    expect(
      Buffer.from(
        await api.downloadMedia(
          { organizationId: 'org', mediaId: 'media' },
          100,
        ),
      ).toString(),
    ).toBe('PDF');
    expect(metadata).toBe(2);
  });

  test('rejects media outside Meta hosts and enforces streamed size', async () => {
    const hostile = provider(async () =>
      Response.json({
        url: 'https://evil.invalid/file',
        mime_type: 'application/pdf',
      }),
    );
    await expect(
      hostile.downloadMedia({ organizationId: 'org', mediaId: 'media' }, 2),
    ).rejects.toMatchObject({ code: 'META_MEDIA_URL_INVALID' });
    const large = provider(async (url) =>
      String(url).includes('graph.facebook.com')
        ? Response.json({
            url: 'https://lookaside.fbsbx.com/file',
            mime_type: 'application/pdf',
          })
        : new Response('12345'),
    );
    await expect(
      large.downloadMedia({ organizationId: 'org', mediaId: 'media' }, 2),
    ).rejects.toMatchObject({ code: 'MEDIA_TOO_LARGE' });
  });
});

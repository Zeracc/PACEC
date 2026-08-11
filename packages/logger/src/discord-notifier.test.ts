import { afterEach, describe, expect, test } from 'bun:test';

import { DiscordNotifier } from './discord-notifier.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('Discord security notifier', () => {
  test('sends a mention-safe alert without arbitrary message content', async () => {
    let payload: Record<string, unknown> | undefined;
    globalThis.fetch = (async (_url, init) => {
      payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const notifier = new DiscordNotifier({
      enabled: true,
      webhookUrl: 'https://discord.com/api/webhooks/test/token',
      service: 'api',
    });

    await notifier.alert('security.test', { errorCode: 'TEST' });

    expect(payload?.allowed_mentions).toEqual({ parse: [] });
    expect(JSON.stringify(payload)).not.toContain('@everyone');
  });
});

import { describe, expect, test } from 'bun:test';

import { MemoryRateLimitStore } from './rate-limit.store.js';

describe('rate limit store', () => {
  test('increments a shared key inside the configured window', async () => {
    const store = new MemoryRateLimitStore();
    const first = await store.increment('login:127.0.0.1', 60_000);
    const second = await store.increment('login:127.0.0.1', 60_000);

    expect(first.count).toBe(1);
    expect(second.count).toBe(2);
    expect(second.expiresAt).toBe(first.expiresAt);
  });
});

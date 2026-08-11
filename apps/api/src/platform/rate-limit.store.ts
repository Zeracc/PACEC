import { createClient, type RedisClientType } from 'redis';

export type RateLimitResult = { count: number; expiresAt: number };

export interface RateLimitStore {
  increment(key: string, windowMs: number): Promise<RateLimitResult>;
  close?(): Promise<void>;
}

export class MemoryRateLimitStore implements RateLimitStore {
  private readonly entries = new Map<
    string,
    { count: number; expiresAt: number }
  >();

  async increment(key: string, windowMs: number) {
    const now = Date.now();
    const existing = this.entries.get(key);
    const entry =
      existing && existing.expiresAt > now
        ? existing
        : { count: 0, expiresAt: now + windowMs };
    entry.count += 1;
    this.entries.set(key, entry);
    if (this.entries.size > 10_000) {
      for (const [candidateKey, candidate] of this.entries) {
        if (candidate.expiresAt <= now) this.entries.delete(candidateKey);
      }
    }
    return { ...entry };
  }
}

export class RedisRateLimitStore implements RateLimitStore {
  private readonly client: RedisClientType;

  constructor(url: string) {
    this.client = createClient({ url });
    this.client.on('error', () => undefined);
  }

  async connect() {
    await this.client.connect();
    await this.client.ping();
    return this;
  }

  async increment(key: string, windowMs: number) {
    const namespacedKey = `pacec:rate-limit:${key}`;
    const result = await this.client.eval(
      `local count = redis.call('INCR', KEYS[1])
       if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
       local ttl = redis.call('PTTL', KEYS[1])
       return {count, ttl}`,
      { keys: [namespacedKey], arguments: [String(windowMs)] },
    );
    if (!Array.isArray(result))
      throw new Error('Invalid Redis rate limit result');
    const count = Number(result[0]);
    const ttl = Math.max(0, Number(result[1]));
    return { count, expiresAt: Date.now() + ttl };
  }

  async close() {
    if (this.client.isOpen) await this.client.quit();
  }
}

import { expect, test } from 'bun:test';

import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';
import { hasPermissions } from './types.js';

test('shared password implementation keeps existing hash compatibility', async () => {
  const passwords = new PasswordService();
  const hash = await passwords.hash('synthetic password');
  expect(await passwords.verify('synthetic password', hash)).toBe(true);
  expect(await passwords.verify('incorrect', hash)).toBe(false);
});
test('shared tokens validate signatures and preserve role permissions', async () => {
  const previous = process.env.JWT_SECRET;
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  try {
    process.env.JWT_SECRET = 'synthetic-secret-32-characters-long-aaa';
    const a = new TokenService();
    const user = {
      id: 'id',
      organizationId: 'org',
      sessionId: 'session',
      name: 'Synthetic',
      email: 'synthetic@example.test',
      role: 'OWNER' as const,
    };
    const token = await a.createAccessToken(user);
    expect((await a.verifyAccessToken(token)).organizationId).toBe('org');
    process.env.JWT_SECRET = 'synthetic-secret-32-characters-long-bbb';
    await expect(new TokenService().verifyAccessToken(token)).rejects.toThrow();
    expect(hasPermissions('VIEWER', ['settings:manage'])).toBe(false);
  } finally {
    if (previousEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnv;
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  }
});

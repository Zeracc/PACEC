import { resolve } from 'node:path';

import {
  createRepositories,
  disconnectPrisma,
  getPrismaClient,
} from '@pacec/database';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import dotenv from 'dotenv';

import { AuthService } from './auth.service.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';
import { hasPermissions } from './types.js';

dotenv.config({ path: resolve(process.cwd(), '../../.env') });
process.env.NODE_ENV = 'development';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';

const passwords = new PasswordService();
const tokens = new TokenService();
const auth = new AuthService(passwords, tokens);

let organizationId = '';
let userId = '';

beforeAll(async () => {
  const prisma = getPrismaClient();
  await prisma.organization.deleteMany();
  const organization = await prisma.organization.create({
    data: {
      name: 'Organização de autenticação',
      slug: 'auth-test-organization',
    },
  });
  organizationId = organization.id;
  const user = await prisma.user.create({
    data: {
      organizationId,
      email: 'owner@auth.test',
      name: 'Usuário proprietário',
      passwordHash: await passwords.hash('a-secure-test-password'),
      role: 'OWNER',
    },
  });
  userId = user.id;
});

afterAll(async () => {
  await disconnectPrisma();
});

describe('authentication', () => {
  test('logs in, rotates refresh tokens, and revokes the session on logout', async () => {
    const login = await auth.login('owner@auth.test', 'a-secure-test-password');
    const accessPrincipal = await tokens.verifyAccessToken(login.accessToken);
    expect(accessPrincipal.id).toBe(userId);
    expect(accessPrincipal.organizationId).toBe(organizationId);

    const refreshed = await auth.refresh(login.refreshToken);
    const refreshedPrincipal = await tokens.verifyAccessToken(
      refreshed.accessToken,
    );
    expect(refreshedPrincipal.sessionId).not.toBe(accessPrincipal.sessionId);

    await auth.logout(refreshedPrincipal, refreshed.refreshToken);
    const session = await createRepositories(
      getPrismaClient(),
    ).sessions.isActive(
      { organizationId },
      refreshedPrincipal.sessionId,
      userId,
    );
    expect(session).toBeNull();
  });

  test('returns the same generic error for absent users and invalid passwords', async () => {
    await expect(
      auth.login('owner@auth.test', 'incorrect-password'),
    ).rejects.toThrow('Invalid email or password.');
    await expect(
      auth.login('missing@auth.test', 'incorrect-password'),
    ).rejects.toThrow('Invalid email or password.');
  });

  test('enforces the initial permission matrix', () => {
    expect(hasPermissions('OWNER', ['users:manage'])).toBe(true);
    expect(hasPermissions('AGENT', ['conversations:write'])).toBe(true);
    expect(hasPermissions('VIEWER', ['users:read'])).toBe(false);
  });
});

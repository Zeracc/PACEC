import { randomUUID } from 'node:crypto';

import { Injectable, UnauthorizedException } from '@nestjs/common';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/juridico-database';

import { loadAuthEnvironment } from './environment.js';
import { PasswordService } from './password.service.js';
import { TokenService } from './token.service.js';
import type { AuthenticatedUser } from './types.js';

const invalidCredentials = () =>
  new UnauthorizedException('Invalid email or password.');

@Injectable()
export class AuthService {
  private readonly environment = loadAuthEnvironment();

  constructor(
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
  ) {}

  async login(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const user =
      await createRepositories(getPrismaClient()).users.findActiveByEmail(
        normalizedEmail,
      );
    if (!user || !(await this.passwords.verify(password, user.passwordHash))) {
      throw invalidCredentials();
    }

    return this.createSessionForUser({
      id: user.id,
      organizationId: user.organizationId,
      role: user.role,
      email: user.email,
      name: user.name,
    });
  }

  async refresh(refreshToken: string) {
    const parsed = this.tokens.parseRefreshToken(refreshToken);
    if (!parsed) throw new UnauthorizedException('Unauthorized.');

    const repositories = createRepositories(getPrismaClient());
    const session = await repositories.sessions.findForRefresh(
      parsed.sessionId,
    );
    if (
      !session ||
      !(await this.passwords.verify(parsed.secret, session.tokenHash))
    ) {
      throw new UnauthorizedException('Unauthorized.');
    }

    const expiresAt = this.refreshExpiry();
    return withTransaction(async ({ sessions, auditLogs }) => {
      const nextSessionId = randomUUID();
      const rawRefreshToken = this.tokens.createRefreshToken(nextSessionId);
      const parsedNext = this.tokens.parseRefreshToken(rawRefreshToken);
      if (!parsedNext) throw new UnauthorizedException('Unauthorized.');

      const nextSession = await sessions.rotate(
        { organizationId: session.organizationId },
        session.id,
        {
          id: nextSessionId,
          userId: session.userId,
          tokenHash: await this.passwords.hash(parsedNext.secret),
          expiresAt,
        },
      );
      await auditLogs.record(
        { organizationId: session.organizationId },
        {
          userId: session.userId,
          entityType: 'Session',
          entityId: session.id,
          action: 'SESSION_REFRESHED',
        },
      );
      return this.issueTokens(
        {
          id: session.user.id,
          organizationId: session.organizationId,
          role: session.user.role,
          email: session.user.email,
          name: session.user.name,
          sessionId: nextSession.id,
        },
        rawRefreshToken,
      );
    });
  }

  async logout(
    user: AuthenticatedUser | undefined,
    refreshToken: string | undefined,
  ) {
    const parsed = refreshToken
      ? this.tokens.parseRefreshToken(refreshToken)
      : null;
    if (!parsed || !user) return;

    const repositories = createRepositories(getPrismaClient());
    await repositories.sessions.revoke(
      { organizationId: user.organizationId },
      parsed.sessionId,
    );
    await repositories.auditLogs.record(
      { organizationId: user.organizationId },
      {
        userId: user.id,
        entityType: 'Session',
        entityId: parsed.sessionId,
        action: 'SESSION_REVOKED',
      },
    );
  }

  async me(user: AuthenticatedUser) {
    const repositories = createRepositories(getPrismaClient());
    const [storedUser, organization] = await Promise.all([
      repositories.users.findActiveById(
        { organizationId: user.organizationId },
        user.id,
      ),
      repositories.organizations.findById(user.organizationId),
    ]);
    if (!storedUser) throw new UnauthorizedException('Unauthorized.');
    return {
      ...this.toPublicUser(storedUser),
      organizationName: organization?.name,
    };
  }

  private async createSessionForUser(
    user: Omit<AuthenticatedUser, 'sessionId'>,
  ) {
    const expiresAt = this.refreshExpiry();
    return withTransaction(async ({ sessions, users, auditLogs }) => {
      const sessionId = randomUUID();
      const refreshToken = this.tokens.createRefreshToken(sessionId);
      const parsedRefresh = this.tokens.parseRefreshToken(refreshToken);
      if (!parsedRefresh) throw invalidCredentials();
      const session = await sessions.create(
        { organizationId: user.organizationId },
        {
          id: sessionId,
          userId: user.id,
          tokenHash: await this.passwords.hash(parsedRefresh.secret),
          expiresAt,
        },
      );
      await users.recordLogin({ organizationId: user.organizationId }, user.id);
      await auditLogs.record(
        { organizationId: user.organizationId },
        {
          userId: user.id,
          entityType: 'Session',
          entityId: session.id,
          action: 'SESSION_CREATED',
        },
      );
      return this.issueTokens({ ...user, sessionId: session.id }, refreshToken);
    });
  }

  private async issueTokens(user: AuthenticatedUser, refreshToken: string) {
    return {
      accessToken: await this.tokens.createAccessToken(user),
      refreshToken,
      user: this.toPublicUser(user),
    };
  }

  private refreshExpiry() {
    return new Date(
      Date.now() + this.environment.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
    );
  }

  private toPublicUser(user: Omit<AuthenticatedUser, 'sessionId'>) {
    return {
      id: user.id,
      organizationId: user.organizationId,
      email: user.email,
      name: user.name,
      role: user.role,
    };
  }
}

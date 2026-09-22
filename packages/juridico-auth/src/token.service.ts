import { randomBytes } from 'node:crypto';

import { Injectable, UnauthorizedException } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';

import { loadAuthEnvironment } from './environment.js';
import type { AuthenticatedUser } from './types.js';

type TokenPayload = Pick<
  AuthenticatedUser,
  'organizationId' | 'role' | 'sessionId' | 'email' | 'name'
>;

@Injectable()
export class TokenService {
  private readonly environment = loadAuthEnvironment();
  private readonly secret = new TextEncoder().encode(
    this.environment.JWT_SECRET,
  );

  async createAccessToken(user: AuthenticatedUser): Promise<string> {
    return new SignJWT({
      organizationId: user.organizationId,
      role: user.role,
      sessionId: user.sessionId,
      email: user.email,
      name: user.name,
    } satisfies TokenPayload)
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(`${this.environment.ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(this.secret);
  }

  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    try {
      const { payload } = await jwtVerify(token, this.secret);
      if (
        typeof payload.sub !== 'string' ||
        typeof payload.organizationId !== 'string' ||
        typeof payload.sessionId !== 'string' ||
        typeof payload.role !== 'string' ||
        typeof payload.email !== 'string' ||
        typeof payload.name !== 'string'
      ) {
        throw new Error('Invalid access token payload.');
      }
      return {
        id: payload.sub,
        organizationId: payload.organizationId,
        sessionId: payload.sessionId,
        role: payload.role as AuthenticatedUser['role'],
        email: payload.email,
        name: payload.name,
      };
    } catch {
      throw new UnauthorizedException('Unauthorized.');
    }
  }

  createRefreshToken(sessionId: string): string {
    return `${sessionId}.${randomBytes(48).toString('base64url')}`;
  }

  parseRefreshToken(
    token: string,
  ): { sessionId: string; secret: string } | null {
    const [sessionId, secret, extra] = token.split('.');
    return sessionId && secret && !extra ? { sessionId, secret } : null;
  }
}

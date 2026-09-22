import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createRepositories, getPrismaClient } from '@pacec/juridico-database';
import { updateLogContext } from '@pacec/logger';
import type { Request } from 'express';

import { IS_PUBLIC_KEY, PERMISSIONS_KEY } from './decorators.js';
import { TokenService } from './token.service.js';
import {
  type AuthenticatedUser,
  hasPermissions,
  type Permission,
} from './types.js';

type RequestWithUser = Request & { user?: AuthenticatedUser };

function extractAccessToken(request: Request): string | undefined {
  const authorization = request.headers.authorization;
  const [scheme, token] = authorization?.split(' ') ?? [];
  if (scheme === 'Bearer' && token) return token;
  return request.cookies?.access_token as string | undefined;
}

@Injectable()
export class AuthenticationGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.isPublic(context)) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = extractAccessToken(request);
    if (!token) throw new UnauthorizedException('Unauthorized.');

    const principal = await this.tokens.verifyAccessToken(token);
    const repositories = createRepositories(getPrismaClient());
    const [session, user] = await Promise.all([
      repositories.sessions.isActive(
        { organizationId: principal.organizationId },
        principal.sessionId,
        principal.id,
      ),
      repositories.users.findActiveById(
        { organizationId: principal.organizationId },
        principal.id,
      ),
    ]);
    if (!session || !user) throw new UnauthorizedException('Unauthorized.');

    request.user = {
      ...principal,
      role: user.role,
      email: user.email,
      name: user.name,
    };
    updateLogContext({
      organizationId: principal.organizationId,
      userId: principal.id,
    });
    return true;
  }

  private isPublic(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? false
    );
  }
}

@Injectable()
export class AuthorizationGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<Permission[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required?.length) return true;

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const user = request.user;
    if (user && hasPermissions(user.role, required)) return true;

    if (user) {
      await createRepositories(getPrismaClient()).auditLogs.record(
        { organizationId: user.organizationId },
        {
          userId: user.id,
          entityType: 'Authorization',
          entityId: context.getHandler().name,
          action: 'AUTHORIZATION_DENIED',
          after: { requiredPermissions: required },
          ipAddress: request.ip,
        },
      );
    }
    throw new ForbiddenException('Forbidden.');
  }
}

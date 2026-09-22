import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';

import type { AuthenticatedUser, Permission } from './types.js';

export const IS_PUBLIC_KEY = 'isPublic';
export const PERMISSIONS_KEY = 'permissions';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

type RequestWithUser = { user?: AuthenticatedUser };

export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser =>
    context.switchToHttp().getRequest<RequestWithUser>()
      .user as AuthenticatedUser,
);

export const OrganizationContext = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string =>
    (
      context.switchToHttp().getRequest<RequestWithUser>()
        .user as AuthenticatedUser
    ).organizationId,
);

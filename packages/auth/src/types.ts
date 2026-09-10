export const permissions = [
  'users:read',
  'users:manage',
  'leads:read',
  'leads:write',
  'conversations:read',
  'conversations:write',
  'settings:read',
  'settings:manage',
  'reports:read',
] as const;

export type Permission = (typeof permissions)[number];
export type UserRole = 'OWNER' | 'ADMIN' | 'MANAGER' | 'AGENT' | 'VIEWER';

export type AuthenticatedUser = {
  id: string;
  organizationId: string;
  role: UserRole;
  sessionId: string;
  email: string;
  name: string;
};

const permissionMatrix: Record<UserRole, readonly Permission[]> = {
  OWNER: permissions,
  ADMIN: permissions,
  MANAGER: [
    'users:read',
    'leads:read',
    'leads:write',
    'conversations:read',
    'conversations:write',
    'settings:read',
    'reports:read',
  ],
  AGENT: [
    'leads:read',
    'leads:write',
    'conversations:read',
    'conversations:write',
    'reports:read',
  ],
  VIEWER: ['leads:read', 'conversations:read', 'reports:read'],
};

export function hasPermissions(
  role: UserRole,
  required: readonly Permission[],
): boolean {
  return required.every((permission) =>
    permissionMatrix[role].includes(permission),
  );
}

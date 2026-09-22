import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser, UserRole } from '@pacec/juridico-auth';
import { PasswordService } from '@pacec/juridico-auth';
import { createRepositories, getPrismaClient } from '@pacec/juridico-database';

const roles: readonly UserRole[] = [
  'OWNER',
  'ADMIN',
  'MANAGER',
  'AGENT',
  'VIEWER',
];

@Injectable()
export class UsersService {
  constructor(private readonly passwords: PasswordService) {}

  async list(currentUser: AuthenticatedUser) {
    const users = await createRepositories(getPrismaClient()).users.list({
      organizationId: currentUser.organizationId,
    });
    return users.map((user) => this.toPublicUser(user));
  }

  async create(
    currentUser: AuthenticatedUser,
    input: {
      email?: string;
      name?: string;
      password?: string;
      role?: UserRole;
    },
  ) {
    const email = input.email?.trim().toLowerCase();
    if (
      !email ||
      !email.includes('@') ||
      !input.name?.trim() ||
      !input.password ||
      input.password.length < 12
    ) {
      throw new BadRequestException('Invalid user input.');
    }
    const role = input.role ?? 'AGENT';
    if (!roles.includes(role)) throw new BadRequestException('Invalid role.');

    const repositories = createRepositories(getPrismaClient());
    const existing = await repositories.users.findActiveByEmail(email);
    if (existing) throw new BadRequestException('Unable to create user.');
    const user = await repositories.users.create(
      { organizationId: currentUser.organizationId },
      {
        email,
        name: input.name.trim(),
        passwordHash: await this.passwords.hash(input.password),
        role,
      },
    );
    await repositories.auditLogs.record(
      { organizationId: currentUser.organizationId },
      {
        userId: currentUser.id,
        entityType: 'User',
        entityId: user.id,
        action: 'USER_CREATED',
        after: { email: user.email, name: user.name, role: user.role },
      },
    );
    return this.toPublicUser(user);
  }

  async update(
    currentUser: AuthenticatedUser,
    id: string,
    input: { name?: string; role?: UserRole; phone?: string | null },
  ) {
    if (input.role && !roles.includes(input.role))
      throw new BadRequestException('Invalid role.');
    if (input.name !== undefined && !input.name.trim())
      throw new BadRequestException('Invalid name.');
    // WhatsApp pessoal opcional — null/'' desvincula, mesma convenção de
    // outros campos opcionais deste endpoint.
    if (input.phone && !/^\+[1-9]\d{9,14}$/.test(input.phone))
      throw new BadRequestException('Invalid phone.');

    const repositories = createRepositories(getPrismaClient());
    const existing = await repositories.users.findById(
      { organizationId: currentUser.organizationId },
      id,
    );
    if (!existing) throw new NotFoundException('User not found.');
    const phone = input.phone === undefined ? undefined : input.phone || null;
    await repositories.users.update(
      { organizationId: currentUser.organizationId },
      id,
      { name: input.name?.trim(), role: input.role, phone },
    );
    await repositories.auditLogs.record(
      { organizationId: currentUser.organizationId },
      {
        userId: currentUser.id,
        entityType: 'User',
        entityId: id,
        action: 'USER_UPDATED',
        before: { name: existing.name, role: existing.role },
        after: {
          name: input.name?.trim() ?? existing.name,
          role: input.role ?? existing.role,
        },
      },
    );
    return this.toPublicUser({
      ...existing,
      name: input.name?.trim() ?? existing.name,
      role: input.role ?? existing.role,
      phone: phone === undefined ? existing.phone : phone,
    });
  }

  async deactivate(currentUser: AuthenticatedUser, id: string) {
    if (id === currentUser.id)
      throw new BadRequestException('You cannot deactivate your own account.');
    const repositories = createRepositories(getPrismaClient());
    const result = await repositories.users.update(
      { organizationId: currentUser.organizationId },
      id,
      { isActive: false },
    );
    if (!result.count) throw new NotFoundException('User not found.');
    await repositories.auditLogs.record(
      { organizationId: currentUser.organizationId },
      {
        userId: currentUser.id,
        entityType: 'User',
        entityId: id,
        action: 'USER_DEACTIVATED',
      },
    );
  }

  private toPublicUser(user: {
    id: string;
    email: string;
    name: string;
    role: string;
    isActive: boolean;
    lastLoginAt?: Date | null;
    phone?: string | null;
  }) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt ?? null,
      phone: user.phone ?? null,
    };
  }
}

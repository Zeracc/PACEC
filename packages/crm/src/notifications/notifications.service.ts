import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/juridico-database';

@Injectable()
export class NotificationsService {
  list(user: AuthenticatedUser): unknown {
    return createRepositories(getPrismaClient()).notifications.listForUser(
      { organizationId: user.organizationId },
      user.id,
    );
  }

  async markRead(user: AuthenticatedUser, id: string) {
    return withTransaction(async (repositories) => {
      const result = await repositories.notifications.markRead(
        { organizationId: user.organizationId },
        user.id,
        id,
      );
      if (!result.count) throw new NotFoundException('Notification not found.');
      return { read: true };
    });
  }
}

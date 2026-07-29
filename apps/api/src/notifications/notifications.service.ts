import { Injectable, NotFoundException } from '@nestjs/common';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';

import type { AuthenticatedUser } from '../auth/types.js';

@Injectable()
export class NotificationsService {
  list(user: AuthenticatedUser) {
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

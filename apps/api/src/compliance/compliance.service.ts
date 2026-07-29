import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';

import type { AuthenticatedUser } from '../auth/types.js';

@Injectable()
export class ComplianceService {
  async exportContact(
    user: AuthenticatedUser,
    input: { phone?: string; email?: string },
  ) {
    if (!input.phone?.trim() && !input.email?.trim()) {
      throw new BadRequestException('Phone or email is required.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const contact = await repositories.contacts.findForExport(scope, {
        phone: input.phone?.trim(),
        email: input.email?.trim(),
      });
      if (!contact) throw new NotFoundException('Contact not found.');
      const data = await repositories.contacts.findByIdWithData(
        scope,
        contact.id,
      );
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Contact',
        entityId: contact.id,
        action: 'CONTACT_DATA_EXPORTED',
        after: { format: 'json' },
      });
      return {
        exportedAt: new Date(),
        organizationId: user.organizationId,
        data,
      };
    });
  }

  audit(user: AuthenticatedUser, query: Record<string, string | undefined>) {
    return createRepositories(getPrismaClient()).auditLogs.list(
      { organizationId: user.organizationId },
      {
        entityType: query.entityType,
        entityId: query.entityId,
        take: Number.parseInt(query.take ?? '100', 10) || 100,
      },
    );
  }

  deadLetters(user: AuthenticatedUser) {
    return createRepositories(getPrismaClient()).outbox.listDeadLetters({
      organizationId: user.organizationId,
    });
  }

  async reactivateContact(user: AuthenticatedUser, id: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const contact = await repositories.contacts.findByIdWithData(scope, id);
      if (!contact) throw new NotFoundException('Contact not found.');
      const result = await repositories.contacts.setOptOut(scope, id, false);
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Contact',
        entityId: id,
        action: 'CONTACT_OPT_OUT_REVERSED',
        before: { optedOutAt: contact.optedOutAt },
        after: { optedOutAt: null },
      });
      return { reactivated: result.count === 1 };
    });
  }
}

import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  qualityCircuitReason,
  WHATSAPP_QUALITY_POLICY,
} from '@pacec/contracts';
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

  async recordOptIn(
    user: AuthenticatedUser,
    id: string,
    input: {
      source?: string;
      evidence?: string;
      categories?: string[];
      occurredAt?: string;
    },
  ) {
    const source = input.source?.trim();
    const evidence = input.evidence?.trim();
    const allowedCategories = [
      'SERVICE',
      'UTILITY',
      'MARKETING',
      'AUTHENTICATION',
    ] as const;
    const categories = [
      ...new Set(
        input.categories?.map((category) => category.trim().toUpperCase()),
      ),
    ].filter((category): category is (typeof allowedCategories)[number] =>
      allowedCategories.includes(
        category as (typeof allowedCategories)[number],
      ),
    );
    const occurredAt = input.occurredAt
      ? new Date(input.occurredAt)
      : new Date();
    if (!source || source.length > 100) {
      throw new BadRequestException('Opt-in source is required.');
    }
    if (!evidence || evidence.length > 2_000) {
      throw new BadRequestException('Opt-in evidence is required.');
    }
    if (!categories.length || categories.length !== input.categories?.length) {
      throw new BadRequestException('Invalid opt-in categories.');
    }
    if (Number.isNaN(occurredAt.getTime()) || occurredAt > new Date()) {
      throw new BadRequestException('Invalid opt-in occurrence date.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const contact = await repositories.contacts.findByIdWithData(scope, id);
      if (!contact) throw new NotFoundException('Contact not found.');
      const result = await repositories.contacts.recordWhatsAppConsent(scope, {
        contactId: id,
        action: 'GRANTED',
        source,
        evidence,
        categories,
        occurredAt,
        recordedByUserId: user.id,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Contact',
        entityId: id,
        action: 'WHATSAPP_OPT_IN_RECORDED',
        before: { optedOutAt: contact.optedOutAt },
        after: {
          consentId: result.consent.id,
          source,
          categories,
          occurredAt,
        },
      });
      return result.consent;
    });
  }

  async listConsents(user: AuthenticatedUser, id: string) {
    const repositories = createRepositories(getPrismaClient());
    const scope = { organizationId: user.organizationId };
    const contact = await repositories.contacts.findByIdWithData(scope, id);
    if (!contact) throw new NotFoundException('Contact not found.');
    return repositories.contacts.listWhatsAppConsents(scope, id);
  }

  async whatsappQuality(user: AuthenticatedUser, id: string) {
    const repositories = createRepositories(getPrismaClient());
    const snapshot = await repositories.whatsappInstances.qualitySnapshot(
      { organizationId: user.organizationId },
      id,
      WHATSAPP_QUALITY_POLICY.lookbackHours,
    );
    if (!snapshot) throw new NotFoundException('WhatsApp instance not found.');
    return {
      ...snapshot,
      policy: WHATSAPP_QUALITY_POLICY,
      evaluatedReason: qualityCircuitReason(snapshot),
    };
  }

  async whatsappInstances(user: AuthenticatedUser) {
    const repositories = createRepositories(getPrismaClient());
    const scope = { organizationId: user.organizationId };
    const instances = await repositories.whatsappInstances.list(scope);
    return Promise.all(
      instances.map(async (instance) => {
        const snapshot = await repositories.whatsappInstances.qualitySnapshot(
          scope,
          instance.id,
          WHATSAPP_QUALITY_POLICY.lookbackHours,
        );
        return {
          ...instance,
          accessTokenEncrypted: undefined,
          webhookSecretHash: undefined,
          quality: snapshot
            ? {
                since: snapshot.since,
                consecutiveFailures: snapshot.consecutiveFailures,
                outboundMessages: snapshot.outboundMessages,
                failedMessages: snapshot.failedMessages,
                contactedRecipients: snapshot.contactedRecipients,
                optedOutRecipients: snapshot.optedOutRecipients,
                evaluatedReason: qualityCircuitReason(snapshot),
              }
            : null,
          policy: WHATSAPP_QUALITY_POLICY,
        };
      }),
    );
  }

  async resetWhatsappCircuit(
    user: AuthenticatedUser,
    id: string,
    reason?: string,
  ) {
    const resetReason = reason?.trim();
    if (!resetReason || resetReason.length < 5 || resetReason.length > 500) {
      throw new BadRequestException(
        'A reset reason between 5 and 500 characters is required.',
      );
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const instance = await repositories.whatsappInstances.findById(scope, id);
      if (!instance) {
        throw new NotFoundException('WhatsApp instance not found.');
      }
      const reset = await repositories.whatsappInstances.resetQualityCircuit(
        scope,
        id,
        new Date(),
      );
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'WhatsAppInstance',
        entityId: id,
        action: 'WHATSAPP_CIRCUIT_RESET',
        before: {
          state: instance.qualityCircuitState,
          reason: instance.qualityCircuitReason,
        },
        after: { state: 'CLOSED', resetReason },
      });
      return { reset: reset.count === 1 };
    });
  }
}

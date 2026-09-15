import { randomUUID } from 'node:crypto';

import { getLogContext } from '@pacec/logger';

import type {
  AppointmentStatus,
  BusinessProcessStatus,
  ConversationStatus,
  LeadDocumentStatus,
  LeadStatus,
  MessageDirection,
  MessageStatus,
  MessageType,
  OutboxStatus,
  PaymentStatus,
  PrismaClient,
  ProcessChecklistItemStatus,
  ProposalStatus,
  SalePaymentStatus,
  ServiceBillingCycle,
  WhatsAppConsentAction,
  WhatsAppConsentCategory,
  WhatsAppProvider,
} from '../generated/prisma/client.js';
import { Prisma } from '../generated/prisma/client.js';
import { CompanyOnboardingRepository } from './onboarding-repository.js';

export type DatabaseClient = PrismaClient | Prisma.TransactionClient;
export type OrganizationScope = { organizationId: string };

export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    throw new Error('Phone must contain between 8 and 15 digits.');
  }
  return `+${digits}`;
}

export class OrganizationRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(data: { name: string; slug: string }) {
    return this.client.organization.create({ data });
  }

  findById(id: string) {
    return this.client.organization.findUnique({ where: { id } });
  }

  findBySlug(slug: string) {
    return this.client.organization.findUnique({ where: { slug } });
  }

  updateSettings(
    id: string,
    data: {
      timezone?: string;
      businessHours?: Prisma.InputJsonValue;
      postClosingFollowUpsEnabled?: boolean;
      postClosingFollowUpSettings?: Prisma.InputJsonValue;
    },
  ) {
    return this.client.organization.update({ where: { id }, data });
  }
}

export class UserRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      email: string;
      name: string;
      passwordHash: string;
      role?: 'OWNER' | 'ADMIN' | 'MANAGER' | 'AGENT' | 'VIEWER';
    },
  ) {
    return this.client.user.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  findByEmail(scope: OrganizationScope, email: string) {
    return this.client.user.findUnique({
      where: {
        organizationId_email: { organizationId: scope.organizationId, email },
      },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.user.findFirst({
      where: { id, organizationId: scope.organizationId },
    });
  }

  findActiveByEmail(email: string) {
    return this.client.user.findFirst({ where: { email, isActive: true } });
  }

  findActiveById(scope: OrganizationScope, id: string) {
    return this.client.user.findFirst({
      where: { id, organizationId: scope.organizationId, isActive: true },
    });
  }

  list(scope: OrganizationScope) {
    return this.client.user.findMany({
      where: { organizationId: scope.organizationId },
      orderBy: { createdAt: 'asc' },
    });
  }

  listNotificationRecipients(scope: OrganizationScope) {
    return this.client.user.findMany({
      where: {
        organizationId: scope.organizationId,
        isActive: true,
        role: { in: ['OWNER', 'ADMIN', 'MANAGER'] },
      },
      select: { id: true },
    });
  }

  update(
    scope: OrganizationScope,
    id: string,
    data: {
      name?: string;
      role?: 'OWNER' | 'ADMIN' | 'MANAGER' | 'AGENT' | 'VIEWER';
      isActive?: boolean;
      // WhatsApp pessoal, opcional — hoje só usado pra alertas internos de
      // processo jurídico (ver packages/judicial-store), nada de auth.
      phone?: string | null;
    },
  ) {
    return this.client.user.updateMany({
      where: { id, organizationId: scope.organizationId },
      data,
    });
  }

  recordLogin(scope: OrganizationScope, id: string) {
    return this.client.user.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { lastLoginAt: new Date() },
    });
  }
}

export class SessionRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: { id?: string; userId: string; tokenHash: string; expiresAt: Date },
  ) {
    return this.client.session.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  findForRefresh(id: string) {
    return this.client.session.findFirst({
      where: {
        id,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        user: { isActive: true },
      },
      include: { user: true },
    });
  }

  isActive(scope: OrganizationScope, id: string, userId: string) {
    return this.client.session.findFirst({
      where: {
        id,
        userId,
        organizationId: scope.organizationId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
  }

  revoke(scope: OrganizationScope, id: string) {
    return this.client.session.updateMany({
      where: { id, organizationId: scope.organizationId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  rotate(
    scope: OrganizationScope,
    id: string,
    data: { id?: string; tokenHash: string; expiresAt: Date; userId: string },
  ) {
    return this.client.session
      .create({ data: { organizationId: scope.organizationId, ...data } })
      .then(async (next) => {
        await this.client.session.updateMany({
          where: { id, organizationId: scope.organizationId, revokedAt: null },
          data: {
            revokedAt: new Date(),
            replacedBySessionId: next.id,
            lastUsedAt: new Date(),
          },
        });
        return next;
      });
  }
}

export class AuditLogRepository {
  constructor(private readonly client: DatabaseClient) {}

  record(
    scope: OrganizationScope,
    data: {
      userId?: string;
      entityType: string;
      entityId: string;
      action: string;
      before?: Prisma.InputJsonValue;
      after?: Prisma.InputJsonValue;
      ipAddress?: string;
    },
  ) {
    const requestContext = getLogContext();
    return this.client.auditLog.create({
      data: {
        organizationId: scope.organizationId,
        ...data,
        ipAddress:
          data.ipAddress ??
          (typeof requestContext.ipAddress === 'string'
            ? requestContext.ipAddress
            : undefined),
      },
    });
  }

  list(
    scope: OrganizationScope,
    filters: { entityType?: string; entityId?: string; take?: number } = {},
  ) {
    return this.client.auditLog.findMany({
      where: {
        organizationId: scope.organizationId,
        entityType: filters.entityType,
        entityId: filters.entityId,
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(filters.take ?? 100, 500),
    });
  }
}

export class ContactRepository {
  constructor(private readonly client: DatabaseClient) {}

  findByPhone(scope: OrganizationScope, phone: string) {
    return this.client.contact.findUnique({
      where: {
        organizationId_phone: {
          organizationId: scope.organizationId,
          phone: normalizePhone(phone),
        },
      },
    });
  }

  upsert(
    scope: OrganizationScope,
    data: {
      phone: string;
      name?: string | null;
      email?: string | null;
      metadata?: Prisma.InputJsonValue;
    },
  ) {
    const phone = normalizePhone(data.phone);
    const contact = { ...data, phone };
    return this.client.contact.upsert({
      where: {
        organizationId_phone: { organizationId: scope.organizationId, phone },
      },
      create: { organizationId: scope.organizationId, ...contact },
      update: {
        phone,
        name: data.name?.trim() ? data.name : undefined,
        email: data.email?.trim() ? data.email : undefined,
        metadata: data.metadata,
      },
    });
  }

  latestWhatsAppConsent(scope: OrganizationScope, contactId: string) {
    return this.client.whatsAppConsent.findFirst({
      where: { organizationId: scope.organizationId, contactId },
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
    });
  }

  listWhatsAppConsents(scope: OrganizationScope, contactId: string) {
    return this.client.whatsAppConsent.findMany({
      where: { organizationId: scope.organizationId, contactId },
      include: {
        recordedByUser: { select: { id: true, name: true, email: true } },
      },
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async recordWhatsAppConsent(
    scope: OrganizationScope,
    data: {
      contactId: string;
      action: WhatsAppConsentAction;
      source: string;
      categories: WhatsAppConsentCategory[];
      evidence?: string;
      occurredAt: Date;
      recordedByUserId?: string;
      optOutReason?: string;
    },
  ) {
    const consent = await this.client.whatsAppConsent.create({
      data: {
        organizationId: scope.organizationId,
        contactId: data.contactId,
        recordedByUserId: data.recordedByUserId,
        action: data.action,
        source: data.source,
        categories: data.categories,
        evidence: data.evidence,
        occurredAt: data.occurredAt,
      },
    });
    const contact = await this.client.contact.updateMany({
      where: { id: data.contactId, organizationId: scope.organizationId },
      data:
        data.action === 'GRANTED'
          ? { optedOutAt: null, optOutReason: null }
          : {
              optedOutAt: data.occurredAt,
              optOutReason: data.optOutReason ?? data.source,
            },
    });
    return { consent, contactUpdated: contact.count === 1 };
  }

  updateName(scope: OrganizationScope, id: string, name: string) {
    return this.client.contact.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { name: name.trim() },
    });
  }

  findByIdWithData(scope: OrganizationScope, id: string) {
    return this.client.contact.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        leads: {
          include: {
            service: true,
            pipelineStage: true,
            qualification: true,
            history: { orderBy: { createdAt: 'asc' } },
            followUps: { orderBy: { scheduledAt: 'asc' } },
          },
        },
        conversations: {
          include: {
            messages: {
              include: { media: true },
              orderBy: { createdAt: 'asc' },
            },
            internalNotes: { orderBy: { createdAt: 'asc' } },
          },
          orderBy: { createdAt: 'asc' },
        },
        whatsappConsents: {
          include: {
            recordedByUser: { select: { id: true, name: true, email: true } },
          },
          orderBy: [
            { occurredAt: 'desc' as const },
            { createdAt: 'desc' as const },
          ],
        },
      },
    });
  }

  findForExport(
    scope: OrganizationScope,
    filters: { phone?: string; email?: string },
  ) {
    const phone = filters.phone ? normalizePhone(filters.phone) : undefined;
    return this.client.contact.findFirst({
      where: {
        organizationId: scope.organizationId,
        phone,
        email: filters.email
          ? { equals: filters.email, mode: 'insensitive' }
          : undefined,
      },
    });
  }
}

export class ServiceRepository {
  constructor(private readonly client: DatabaseClient) {}

  listActive(scope: OrganizationScope) {
    return this.client.service.findMany({
      where: { organizationId: scope.organizationId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  list(scope: OrganizationScope) {
    return this.client.service.findMany({
      where: { organizationId: scope.organizationId },
      include: {
        prices: {
          where: { isActive: true },
          orderBy: { version: 'desc' },
          take: 1,
        },
        documentRequirements: {
          where: { isActive: true },
          orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.service.findFirst({
      where: { id, organizationId: scope.organizationId },
    });
  }

  create(
    scope: OrganizationScope,
    data: {
      name: string;
      description?: string;
      processType?: string;
      isActive?: boolean;
      qualificationFields?: Prisma.InputJsonValue;
      requiresMeeting?: boolean;
      meetingDurationMinutes?: number;
      meetingLeadTimeHours?: number;
    },
  ) {
    return this.client.service.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  update(
    scope: OrganizationScope,
    id: string,
    data: {
      name?: string;
      description?: string | null;
      processType?: string;
      isActive?: boolean;
      qualificationFields?: Prisma.InputJsonValue;
      requiresMeeting?: boolean;
      meetingDurationMinutes?: number;
      meetingLeadTimeHours?: number;
    },
  ) {
    return this.client.service.updateMany({
      where: { id, organizationId: scope.organizationId },
      data,
    });
  }
}

export class ServicePriceRepository {
  constructor(private readonly client: DatabaseClient) {}

  currentForService(scope: OrganizationScope, serviceId: string) {
    return this.client.servicePrice.findFirst({
      where: {
        organizationId: scope.organizationId,
        serviceId,
        isActive: true,
      },
      orderBy: { version: 'desc' },
    });
  }

  async createVersion(
    scope: OrganizationScope,
    serviceId: string,
    data: {
      amountInCents: number;
      setupFeeInCents: number;
      billingCycle: ServiceBillingCycle;
    },
  ) {
    await this.client.$queryRaw(
      Prisma.sql`
        SELECT 1::integer AS locked
        FROM (
          SELECT pg_advisory_xact_lock(
            hashtextextended(${`service-price:${serviceId}`}, 0)
          )
        ) acquired
      `,
    );
    const latest = await this.client.servicePrice.findFirst({
      where: { organizationId: scope.organizationId, serviceId },
      orderBy: { version: 'desc' },
    });
    await this.client.servicePrice.updateMany({
      where: {
        organizationId: scope.organizationId,
        serviceId,
        isActive: true,
      },
      data: { isActive: false, deactivatedAt: new Date() },
    });
    return this.client.servicePrice.create({
      data: {
        organizationId: scope.organizationId,
        serviceId,
        version: (latest?.version ?? 0) + 1,
        currency: 'BRL',
        ...data,
      },
    });
  }
}

export class ServiceDocumentRequirementRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      serviceId: string;
      code: string;
      name: string;
      description?: string;
      isRequired: boolean;
      ocrEnabled: boolean;
      acceptedMimeTypes: Prisma.InputJsonValue;
      position: number;
    },
  ) {
    return this.client.serviceDocumentRequirement.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.serviceDocumentRequirement.findFirst({
      where: { id, organizationId: scope.organizationId },
    });
  }

  findByCode(scope: OrganizationScope, serviceId: string, code: string) {
    return this.client.serviceDocumentRequirement.findFirst({
      where: { organizationId: scope.organizationId, serviceId, code },
    });
  }

  listActiveForService(scope: OrganizationScope, serviceId: string) {
    return this.client.serviceDocumentRequirement.findMany({
      where: {
        organizationId: scope.organizationId,
        serviceId,
        isActive: true,
      },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
  }

  update(
    scope: OrganizationScope,
    id: string,
    data: {
      name?: string;
      description?: string | null;
      isRequired?: boolean;
      ocrEnabled?: boolean;
      acceptedMimeTypes?: Prisma.InputJsonValue;
      position?: number;
      isActive?: boolean;
    },
  ) {
    return this.client.serviceDocumentRequirement.updateMany({
      where: { id, organizationId: scope.organizationId },
      data,
    });
  }
}

export class ProposalRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      leadId: string;
      serviceId: string;
      servicePriceId?: string;
      amountInCents: number;
      setupFeeInCents: number;
      discountInCents: number;
      firstChargeAmountInCents: number;
      billingCycle: ServiceBillingCycle;
      scope?: string;
      estimatedCompletionDays?: number;
      notes?: string;
      validUntil?: Date;
    },
  ) {
    return this.client.proposal.create({
      data: { organizationId: scope.organizationId, currency: 'BRL', ...data },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.proposal.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        lead: {
          include: {
            contact: true,
            conversations: {
              where: { status: { not: 'CLOSED' } },
              include: { whatsappInstance: true },
              orderBy: { lastMessageAt: 'desc' },
              take: 1,
            },
          },
        },
        service: true,
        sale: true,
        payments: { orderBy: { createdAt: 'desc' } },
        events: {
          include: { user: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
  }

  findByPublicTokenHash(tokenHash: string) {
    return this.client.proposal.findFirst({
      where: { publicTokenHash: tokenHash },
      include: {
        service: true,
        lead: { include: { contact: true } },
        sale: true,
        payments: { orderBy: { createdAt: 'desc' } },
      },
    });
  }

  setPublicToken(
    scope: OrganizationScope,
    id: string,
    tokenHash: string,
    expiresAt: Date,
  ) {
    return this.client.proposal.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { publicTokenHash: tokenHash, publicTokenExpiresAt: expiresAt },
    });
  }

  recordEvent(
    scope: OrganizationScope,
    proposalId: string,
    data: {
      userId?: string;
      action: string;
      data?: Prisma.InputJsonValue;
    },
  ) {
    return this.client.proposalEvent.create({
      data: { organizationId: scope.organizationId, proposalId, ...data },
    });
  }

  updateStatus(
    scope: OrganizationScope,
    id: string,
    expectedStatuses: ProposalStatus[],
    data: {
      status: ProposalStatus;
      sentAt?: Date;
      acceptedAt?: Date;
      rejectedAt?: Date;
      canceledAt?: Date;
    },
  ) {
    return this.client.proposal.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        status: { in: expectedStatuses },
      },
      data,
    });
  }
}

export class PaymentRepository {
  constructor(private readonly client: DatabaseClient) {}

  acquireLock(provider: string, externalReference: string) {
    return this.client
      .$queryRaw(
        Prisma.sql`
          SELECT 1::integer AS locked
          FROM (
            SELECT pg_advisory_xact_lock(
              hashtextextended(${`payment:${provider}:${externalReference}`}, 0)
            )
          ) acquired
        `,
      )
      .then(() => undefined);
  }

  create(
    scope: OrganizationScope,
    data: {
      proposalId: string;
      saleId?: string;
      provider: string;
      amountInCents: number;
      dueAt: Date;
      externalReference: string;
      checkoutUrl?: string;
      idempotencyKey: string;
    },
  ) {
    return this.client.payment.create({
      data: { organizationId: scope.organizationId, currency: 'BRL', ...data },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.payment.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        sale: true,
        proposal: {
          include: {
            service: true,
            lead: {
              include: {
                contact: true,
                conversations: {
                  where: { status: { not: 'CLOSED' } },
                  include: { whatsappInstance: true },
                  orderBy: { lastMessageAt: 'desc' },
                  take: 1,
                },
              },
            },
          },
        },
      },
    });
  }

  findBySale(scope: OrganizationScope, saleId: string) {
    return this.client.payment.findFirst({
      where: { organizationId: scope.organizationId, saleId },
      orderBy: { createdAt: 'desc' },
    });
  }

  findByIdempotencyKey(scope: OrganizationScope, idempotencyKey: string) {
    return this.client.payment.findUnique({
      where: {
        organizationId_idempotencyKey: {
          organizationId: scope.organizationId,
          idempotencyKey,
        },
      },
    });
  }

  findByExternalReference(provider: string, externalReference: string) {
    return this.client.payment.findUnique({
      where: { provider_externalReference: { provider, externalReference } },
      include: {
        sale: true,
        proposal: {
          include: {
            service: true,
            lead: {
              include: {
                contact: true,
                conversations: {
                  where: { status: { not: 'CLOSED' } },
                  include: { whatsappInstance: true },
                  orderBy: { lastMessageAt: 'desc' },
                  take: 1,
                },
              },
            },
          },
        },
      },
    });
  }

  updateStatus(
    scope: OrganizationScope,
    id: string,
    status: PaymentStatus,
    occurredAt = new Date(),
  ) {
    return this.client.payment.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        status,
        confirmedAt: status === 'PAID' ? occurredAt : undefined,
        canceledAt: status === 'CANCELED' ? occurredAt : undefined,
        failedAt: status === 'FAILED' ? occurredAt : undefined,
        refundedAt: status === 'REFUNDED' ? occurredAt : undefined,
      },
    });
  }

  async recordWebhookIfNew(
    scope: OrganizationScope,
    data: {
      paymentId?: string;
      provider: string;
      externalEventId: string;
      payload?: Prisma.InputJsonValue;
    },
  ) {
    const payload =
      data.payload === undefined ? null : JSON.stringify(data.payload);
    const inserted = await this.client.$queryRaw<
      Array<{ id: string }>
    >(Prisma.sql`
      INSERT INTO "PaymentWebhookEvent" (
        "id", "organizationId", "paymentId", "provider", "externalEventId", "payload"
      ) VALUES (
        ${randomUUID()}::uuid,
        ${scope.organizationId}::uuid,
        ${data.paymentId ?? null}::uuid,
        ${data.provider},
        ${data.externalEventId},
        ${payload}::jsonb
      )
      ON CONFLICT ("provider", "externalEventId") DO NOTHING
      RETURNING "id"
    `);
    const event = await this.client.paymentWebhookEvent.findUniqueOrThrow({
      where: {
        provider_externalEventId: {
          provider: data.provider,
          externalEventId: data.externalEventId,
        },
      },
    });
    return { inserted: inserted.length > 0, event };
  }

  markWebhookProcessed(id: string) {
    return this.client.paymentWebhookEvent.update({
      where: { id },
      data: { processedAt: new Date() },
    });
  }
}

export class SaleRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      proposalId: string;
      leadId: string;
      serviceId: string;
      paymentStatus: SalePaymentStatus;
      firstChargeAmountInCents: number;
      recurringAmountInCents: number;
      setupFeeInCents: number;
      billingCycle: ServiceBillingCycle;
      paidAt?: Date;
    },
  ) {
    return this.client.sale.create({
      data: { organizationId: scope.organizationId, currency: 'BRL', ...data },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.sale.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: { proposal: true },
    });
  }

  updatePayment(
    scope: OrganizationScope,
    id: string,
    paymentStatus: SalePaymentStatus,
  ) {
    return this.client.sale.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        paymentStatus,
        paidAt: paymentStatus === 'PAID' ? new Date() : null,
      },
    });
  }
}

export class LeadDocumentRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      leadId: string;
      messageMediaId?: string;
      requirementId?: string;
      processId?: string;
      checklistItemId?: string;
      personName?: string;
      documentType: string;
      ocrStatus?: 'NOT_REQUESTED' | 'PENDING';
      reviewNotes?: string;
    },
  ) {
    return this.client.leadDocument.create({
      data: { organizationId: scope.organizationId, ...data },
      include: {
        messageMedia: true,
        requirement: true,
        process: true,
        checklistItem: true,
      },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.leadDocument.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        messageMedia: true,
        requirement: true,
        process: true,
        checklistItem: true,
      },
    });
  }

  findByMedia(scope: OrganizationScope, messageMediaId: string) {
    return this.client.leadDocument.findFirst({
      where: { organizationId: scope.organizationId, messageMediaId },
    });
  }

  listUnassociated(scope: OrganizationScope) {
    return this.client.leadDocument.findMany({
      where: {
        organizationId: scope.organizationId,
        checklistItemId: null,
        messageMediaId: { not: null },
      },
      include: {
        messageMedia: true,
        lead: { include: { contact: true, service: true } },
        process: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  review(
    scope: OrganizationScope,
    id: string,
    status: LeadDocumentStatus,
    review: { notes?: string; reviewedByUserId: string },
  ) {
    return this.client.leadDocument.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        status,
        reviewNotes: review.notes,
        reviewedByUserId: review.reviewedByUserId,
        reviewedAt: new Date(),
      },
    });
  }

  markOcrProcessing(scope: OrganizationScope, id: string) {
    return this.client.leadDocument.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        ocrStatus: 'PENDING',
      },
      data: { ocrStatus: 'PROCESSING' },
    });
  }

  completeOcr(
    scope: OrganizationScope,
    id: string,
    data: {
      provider: string;
      text?: string;
      fields: Prisma.InputJsonValue;
      confidence?: number;
    },
  ) {
    return this.client.leadDocument.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        ocrStatus: 'PROCESSING',
      },
      data: {
        ocrStatus: 'COMPLETED',
        ocrProvider: data.provider,
        extractedText: data.text,
        extractedData: data.fields,
        confidence: data.confidence,
        ocrProcessedAt: new Date(),
      },
    });
  }

  failOcr(scope: OrganizationScope, id: string, provider: string) {
    return this.client.leadDocument.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { ocrStatus: 'FAILED', ocrProvider: provider },
    });
  }

  updateExtractedData(
    scope: OrganizationScope,
    id: string,
    fields: Prisma.InputJsonValue,
  ) {
    return this.client.leadDocument.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        ocrStatus: 'COMPLETED',
      },
      data: { extractedData: fields },
    });
  }

  resetOcrPending(scope: OrganizationScope, id: string) {
    return this.client.leadDocument.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { ocrStatus: 'PENDING' },
    });
  }

  retryFailedOcr(scope: OrganizationScope, id: string) {
    return this.client.leadDocument.updateMany({
      where: { id, organizationId: scope.organizationId, ocrStatus: 'FAILED' },
      data: {
        ocrStatus: 'PENDING',
        ocrProvider: null,
        extractedText: null,
        extractedData: Prisma.DbNull,
        confidence: null,
        ocrProcessedAt: null,
      },
    });
  }
}

export class BusinessProcessRepository {
  constructor(private readonly client: DatabaseClient) {}

  list(
    scope: OrganizationScope,
    filters: {
      status?: BusinessProcessStatus;
      responsibleId?: string;
      stalledBefore?: Date;
    } = {},
  ) {
    return this.client.businessProcess.findMany({
      where: {
        organizationId: scope.organizationId,
        status: filters.status,
        responsibleId: filters.responsibleId,
        lastActivityAt: filters.stalledBefore
          ? { lt: filters.stalledBefore }
          : undefined,
      },
      include: {
        lead: { include: { contact: true } },
        service: true,
        responsible: { select: { id: true, name: true, email: true } },
        checklist: { orderBy: { position: 'asc' } },
      },
      orderBy: [{ updatedAt: 'desc' }],
      take: 500,
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.businessProcess.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        lead: {
          include: {
            contact: true,
            conversations: {
              include: { whatsappInstance: true },
              orderBy: { lastMessageAt: 'desc' },
            },
          },
        },
        sale: true,
        service: true,
        responsible: { select: { id: true, name: true, email: true } },
        checklist: {
          include: {
            documents: { include: { messageMedia: true } },
            responsible: { select: { id: true, name: true, email: true } },
          },
          orderBy: { position: 'asc' },
        },
        documents: {
          include: {
            messageMedia: true,
            checklistItem: true,
            reviewedBy: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
        history: {
          include: { user: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        },
        companyOnboarding: {
          include: {
            partners: {
              include: {
                documents: {
                  where: { isCurrent: true },
                  include: { leadDocument: true },
                },
              },
              orderBy: { position: 'asc' },
            },
            issues: { orderBy: { createdAt: 'desc' } },
          },
        },
      },
    });
  }

  findBySale(scope: OrganizationScope, saleId: string) {
    return this.client.businessProcess.findFirst({
      where: { organizationId: scope.organizationId, saleId },
    });
  }

  findActiveForLead(scope: OrganizationScope, leadId: string) {
    return this.client.businessProcess.findFirst({
      where: {
        organizationId: scope.organizationId,
        leadId,
        status: { notIn: ['COMPLETED', 'CANCELED'] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  linkPaidSale(scope: OrganizationScope, id: string, saleId: string) {
    return this.client.businessProcess.updateMany({
      where: { id, organizationId: scope.organizationId, saleId: null },
      data: { saleId, lastActivityAt: new Date() },
    });
  }

  createWithChecklist(
    scope: OrganizationScope,
    data: {
      leadId: string;
      saleId?: string;
      serviceId: string;
      responsibleId?: string;
      type?: string;
      status?: BusinessProcessStatus;
      deadlineAt?: Date;
      requirements: Array<{
        id?: string;
        code: string;
        name: string;
        description: string | null;
        isRequired: boolean;
        ocrEnabled: boolean;
        acceptedMimeTypes: Prisma.JsonValue | null;
        position: number;
      }>;
    },
  ) {
    return this.client.businessProcess.create({
      data: {
        organizationId: scope.organizationId,
        leadId: data.leadId,
        saleId: data.saleId,
        serviceId: data.serviceId,
        responsibleId: data.responsibleId,
        type: data.type ?? 'GENERAL',
        status: data.status,
        deadlineAt: data.deadlineAt,
        checklist: {
          create: data.requirements.map((requirement) => ({
            organizationId: scope.organizationId,
            requirementId: requirement.id,
            code: requirement.code,
            name: requirement.name,
            description: requirement.description,
            isRequired: requirement.isRequired,
            ocrEnabled: requirement.ocrEnabled,
            acceptedMimeTypes: requirement.acceptedMimeTypes ?? Prisma.JsonNull,
            position: requirement.position,
          })),
        },
        history: {
          create: {
            organizationId: scope.organizationId,
            action: 'PROCESS_CREATED',
          },
        },
      },
      include: { checklist: { orderBy: { position: 'asc' } } },
    });
  }

  update(
    scope: OrganizationScope,
    id: string,
    data: {
      status?: BusinessProcessStatus;
      responsibleId?: string | null;
      deadlineAt?: Date | null;
      notes?: string | null;
      corporateData?: Prisma.InputJsonValue | typeof Prisma.JsonNull;
      completedAt?: Date | null;
    },
  ) {
    return this.client.businessProcess.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { ...data, lastActivityAt: new Date() },
    });
  }

  async findRequestedItemForLead(scope: OrganizationScope, leadId: string) {
    const process = await this.client.businessProcess.findFirst({
      where: {
        organizationId: scope.organizationId,
        leadId,
        status: { notIn: ['COMPLETED', 'CANCELED'] },
        sale: { paymentStatus: 'PAID' },
      },
      orderBy: { lastActivityAt: 'desc' },
      select: { id: true },
    });
    if (!process) return [];
    return this.client.processChecklistItem.findMany({
      where: {
        organizationId: scope.organizationId,
        processId: process.id,
        status: 'REQUESTED',
      },
      include: { process: true, requirement: true },
      orderBy: [{ position: 'asc' }, { requestedAt: 'asc' }],
    });
  }

  requestPendingItems(
    scope: OrganizationScope,
    processId: string,
    dueAt?: Date,
  ) {
    return this.client.processChecklistItem.updateMany({
      where: {
        organizationId: scope.organizationId,
        processId,
        status: 'PENDING',
      },
      data: { status: 'REQUESTED', requestedAt: new Date(), dueAt },
    });
  }

  findNextPendingItem(scope: OrganizationScope, processId: string) {
    return this.client.processChecklistItem.findFirst({
      where: {
        organizationId: scope.organizationId,
        processId,
        status: 'PENDING',
      },
      orderBy: { position: 'asc' },
    });
  }

  requestItem(scope: OrganizationScope, id: string, dueAt?: Date) {
    return this.client.processChecklistItem.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        status: 'PENDING',
      },
      data: { status: 'REQUESTED', requestedAt: new Date(), dueAt },
    });
  }

  updateItemStatus(
    scope: OrganizationScope,
    id: string,
    status: ProcessChecklistItemStatus,
    data: {
      responsibleId?: string | null;
      notes?: string | null;
      rejectionReason?: string | null;
    } = {},
  ) {
    return this.client.processChecklistItem.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        ...data,
        status,
        receivedAt: ['RECEIVED', 'UNDER_REVIEW'].includes(status)
          ? new Date()
          : undefined,
        reviewStartedAt: status === 'UNDER_REVIEW' ? new Date() : undefined,
        approvedAt: status === 'APPROVED' ? new Date() : null,
        rejectedAt: status === 'REJECTED' ? new Date() : null,
        rejectionReason:
          status === 'REJECTED'
            ? data.rejectionReason
            : ['APPROVED', 'PENDING'].includes(status)
              ? null
              : data.rejectionReason,
        completedAt: ['APPROVED', 'NOT_APPLICABLE'].includes(status)
          ? new Date()
          : null,
      },
    });
  }

  touch(scope: OrganizationScope, id: string) {
    return this.client.businessProcess.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { lastActivityAt: new Date() },
    });
  }

  recordHistory(
    scope: OrganizationScope,
    processId: string,
    data: {
      userId?: string;
      action: string;
      before?: Prisma.InputJsonValue;
      after?: Prisma.InputJsonValue;
    },
  ) {
    return this.client.businessProcessHistory.create({
      data: {
        organizationId: scope.organizationId,
        processId,
        ...data,
      },
    });
  }
}

export class PipelineRepository {
  constructor(private readonly client: DatabaseClient) {}

  findDefaultInitialStage(scope: OrganizationScope) {
    return this.client.pipelineStage.findFirst({
      where: {
        organizationId: scope.organizationId,
        pipeline: { isDefault: true },
      },
      orderBy: { position: 'asc' },
    });
  }

  listWithStages(scope: OrganizationScope) {
    return this.client.pipeline.findMany({
      where: { organizationId: scope.organizationId },
      include: { stages: { orderBy: { position: 'asc' } } },
      orderBy: { name: 'asc' },
    });
  }

  findStage(scope: OrganizationScope, id: string) {
    return this.client.pipelineStage.findFirst({
      where: { id, organizationId: scope.organizationId },
    });
  }

  findStageByName(scope: OrganizationScope, name: string) {
    return this.client.pipelineStage.findFirst({
      where: {
        organizationId: scope.organizationId,
        name,
        pipeline: { isDefault: true },
      },
    });
  }
}

export class MessageTemplateRepository {
  constructor(private readonly client: DatabaseClient) {}

  list(scope: OrganizationScope) {
    return this.client.messageTemplate.findMany({
      where: { organizationId: scope.organizationId },
      orderBy: [{ code: 'asc' }, { version: 'desc' }],
    });
  }

  findCurrent(scope: OrganizationScope, code: string) {
    return this.client.messageTemplate.findFirst({
      where: {
        organizationId: scope.organizationId,
        code,
        isActive: true,
      },
      orderBy: [{ isDefault: 'desc' }, { version: 'desc' }],
    });
  }

  createVersion(
    scope: OrganizationScope,
    data: {
      code: string;
      content: string;
      variables?: Prisma.InputJsonValue;
      metaTemplateName?: string;
      metaTemplateLanguage?: string;
      metaTemplateComponents?: Prisma.InputJsonValue;
      isDefault?: boolean;
    },
  ) {
    return this.client.messageTemplate
      .aggregate({
        where: { organizationId: scope.organizationId, code: data.code },
        _max: { version: true },
      })
      .then((result) =>
        this.client.messageTemplate.create({
          data: {
            organizationId: scope.organizationId,
            ...data,
            version: (result._max.version ?? 0) + 1,
          },
        }),
      );
  }
}

export class WhatsAppInstanceRepository {
  constructor(private readonly client: DatabaseClient) {}

  upsert(
    scope: OrganizationScope,
    data: {
      provider: WhatsAppProvider;
      externalInstanceId: string;
      displayName: string;
      phoneNumber?: string | null;
      accessTokenEncrypted?: string | null;
      webhookSecretHash?: string | null;
      uazapiBaseUrl?: string | null;
      metaWabaId?: string | null;
      metaApiVersion?: string | null;
      metaJudicialTemplateName?: string | null;
      metaJudicialTemplateLanguage?: string | null;
      isActive?: boolean;
    },
  ) {
    return this.client.whatsAppInstance.upsert({
      where: {
        organizationId_provider_externalInstanceId: {
          organizationId: scope.organizationId,
          provider: data.provider,
          externalInstanceId: data.externalInstanceId,
        },
      },
      create: { organizationId: scope.organizationId, ...data },
      update: data,
    });
  }

  list(scope: OrganizationScope) {
    return this.client.whatsAppInstance.findMany({
      where: { organizationId: scope.organizationId },
      orderBy: { createdAt: 'asc' },
    });
  }

  findByExternalId(
    scope: OrganizationScope,
    provider: WhatsAppProvider,
    externalInstanceId: string,
  ) {
    return this.client.whatsAppInstance.findUnique({
      where: {
        organizationId_provider_externalInstanceId: {
          organizationId: scope.organizationId,
          provider,
          externalInstanceId,
        },
      },
    });
  }

  findActiveByProviderExternalId(
    provider: WhatsAppProvider,
    externalInstanceId: string,
  ) {
    return this.client.whatsAppInstance.findFirst({
      where: { provider, externalInstanceId, isActive: true },
    });
  }

  updateConnectionStatus(
    scope: OrganizationScope,
    id: string,
    connectionStatus: string,
    occurredAt: Date,
  ) {
    return this.client.whatsAppInstance.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        connectionStatus,
        connectedAt:
          connectionStatus.toLowerCase() === 'connected'
            ? occurredAt
            : undefined,
      },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.whatsAppInstance.findFirst({
      where: { id, organizationId: scope.organizationId },
    });
  }

  async acquireQualityCircuitPermit(
    scope: OrganizationScope,
    id: string,
    now: Date,
    cooldownMinutes: number,
  ) {
    const instance = await this.findById(scope, id);
    if (!instance) return { allowed: false as const, reason: 'NOT_FOUND' };
    if (instance.qualityCircuitState === 'CLOSED') {
      return { allowed: true as const, probe: false as const, instance };
    }
    if (instance.qualityCircuitState === 'HALF_OPEN') {
      const staleAt = instance.qualityCircuitOpenedAt
        ? new Date(
            instance.qualityCircuitOpenedAt.getTime() +
              cooldownMinutes * 60_000,
          )
        : new Date(now.getTime() + cooldownMinutes * 60_000);
      if (staleAt > now) {
        return { allowed: false as const, reason: 'PROBE_BUSY' };
      }
      const reclaimed = await this.client.whatsAppInstance.updateMany({
        where: {
          id,
          organizationId: scope.organizationId,
          qualityCircuitState: 'HALF_OPEN',
          qualityCircuitOpenedAt: instance.qualityCircuitOpenedAt,
        },
        data: { qualityCircuitOpenedAt: now },
      });
      return reclaimed.count
        ? { allowed: true as const, probe: true as const, instance }
        : { allowed: false as const, reason: 'PROBE_BUSY' };
    }
    const retryAt = instance.qualityCircuitOpenedAt
      ? new Date(
          instance.qualityCircuitOpenedAt.getTime() + cooldownMinutes * 60_000,
        )
      : new Date(now.getTime() + cooldownMinutes * 60_000);
    if (retryAt > now) {
      return { allowed: false as const, reason: 'OPEN', retryAt };
    }
    const claimed = await this.client.whatsAppInstance.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        qualityCircuitState: 'OPEN',
        qualityCircuitOpenedAt: instance.qualityCircuitOpenedAt,
      },
      data: {
        qualityCircuitState: 'HALF_OPEN',
        qualityCircuitOpenedAt: now,
      },
    });
    if (!claimed.count) {
      return { allowed: false as const, reason: 'PROBE_BUSY' };
    }
    return { allowed: true as const, probe: true as const, instance };
  }

  async recordQualitySuccess(scope: OrganizationScope, id: string, now: Date) {
    const recovered = await this.client.whatsAppInstance.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        qualityCircuitState: 'HALF_OPEN',
      },
      data: {
        qualityCircuitState: 'CLOSED',
        qualityCircuitOpenedAt: null,
        qualityCircuitReason: null,
        qualityConsecutiveFailures: 0,
        qualityLastSuccessAt: now,
        qualityWindowStartedAt: now,
      },
    });
    if (recovered.count) return recovered;
    return this.client.whatsAppInstance.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        qualityCircuitState: 'CLOSED',
      },
      data: {
        qualityConsecutiveFailures: 0,
        qualityLastSuccessAt: now,
      },
    });
  }

  async recordQualityFailure(scope: OrganizationScope, id: string, now: Date) {
    await this.client.whatsAppInstance.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        qualityConsecutiveFailures: { increment: 1 },
        qualityLastFailureAt: now,
      },
    });
    return this.findById(scope, id);
  }

  openQualityCircuit(
    scope: OrganizationScope,
    id: string,
    reason: string,
    now: Date,
  ) {
    return this.client.whatsAppInstance.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        qualityCircuitState: { not: 'OPEN' },
      },
      data: {
        qualityCircuitState: 'OPEN',
        qualityCircuitOpenedAt: now,
        qualityCircuitReason: reason.slice(0, 255),
      },
    });
  }

  resetQualityCircuit(scope: OrganizationScope, id: string, now: Date) {
    return this.client.whatsAppInstance.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        qualityCircuitState: 'CLOSED',
        qualityCircuitOpenedAt: null,
        qualityCircuitReason: null,
        qualityWindowStartedAt: now,
        qualityConsecutiveFailures: 0,
      },
    });
  }

  async qualitySnapshot(
    scope: OrganizationScope,
    id: string,
    lookbackHours: number,
    now = new Date(),
  ) {
    const instance = await this.findById(scope, id);
    if (!instance) return null;
    const lookback = new Date(now.getTime() - lookbackHours * 60 * 60_000);
    const since =
      instance.qualityWindowStartedAt > lookback
        ? instance.qualityWindowStartedAt
        : lookback;
    const messageWhere = {
      organizationId: scope.organizationId,
      whatsappInstanceId: id,
      direction: 'OUTBOUND' as const,
      createdAt: { gte: since },
      status: {
        in: ['SENT', 'DELIVERED', 'READ', 'FAILED'] satisfies MessageStatus[],
      },
    };
    const [outboundMessages, failedMessages, contacted, optedOut] =
      await Promise.all([
        this.client.message.count({ where: messageWhere }),
        this.client.message.count({
          where: { ...messageWhere, status: 'FAILED' },
        }),
        this.client.conversation.findMany({
          where: {
            organizationId: scope.organizationId,
            whatsappInstanceId: id,
            messages: { some: messageWhere },
          },
          distinct: ['contactId'],
          select: { contactId: true },
        }),
        this.client.whatsAppConsent.findMany({
          where: {
            organizationId: scope.organizationId,
            action: 'REVOKED',
            occurredAt: { gte: since },
            contact: {
              conversations: {
                some: {
                  whatsappInstanceId: id,
                  messages: { some: messageWhere },
                },
              },
            },
          },
          distinct: ['contactId'],
          select: { contactId: true },
        }),
      ]);
    return {
      instance,
      since,
      consecutiveFailures: instance.qualityConsecutiveFailures,
      outboundMessages,
      failedMessages,
      contactedRecipients: contacted.length,
      optedOutRecipients: optedOut.length,
    };
  }
}

export class LeadRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      contactId: string;
      pipelineStageId: string;
      serviceId?: string;
      ownerId?: string;
      source?: string;
      nextActionAt?: Date;
    },
  ) {
    return this.client.lead.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.lead.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: { service: true },
    });
  }

  findActiveForContact(scope: OrganizationScope, contactId: string) {
    return this.client.lead.findFirst({
      where: {
        organizationId: scope.organizationId,
        contactId,
        status: { in: ['NEW', 'QUALIFYING', 'QUALIFIED', 'NURTURING'] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  findActiveForContactAndService(
    scope: OrganizationScope,
    contactId: string,
    serviceId: string,
  ) {
    return this.client.lead.findFirst({
      where: {
        organizationId: scope.organizationId,
        contactId,
        serviceId,
        status: { in: ['NEW', 'QUALIFYING', 'QUALIFIED', 'NURTURING'] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  findWithQualification(scope: OrganizationScope, id: string) {
    return this.client.lead.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: { qualification: true, service: true },
    });
  }

  findDetails(scope: OrganizationScope, id: string) {
    return this.client.lead.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        contact: true,
        service: {
          include: {
            prices: {
              where: { isActive: true },
              orderBy: { version: 'desc' },
              take: 1,
            },
            documentRequirements: {
              where: { isActive: true },
              orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
            },
          },
        },
        pipelineStage: true,
        owner: { select: { id: true, name: true, email: true } },
        qualification: true,
        alerts: { orderBy: { createdAt: 'desc' } },
        history: { orderBy: { createdAt: 'desc' } },
        conversations: {
          include: {
            messages: {
              include: { media: true },
              orderBy: { createdAt: 'asc' },
            },
            internalNotes: { orderBy: { createdAt: 'desc' } },
          },
          orderBy: { lastMessageAt: 'desc' },
        },
        followUps: { orderBy: { scheduledAt: 'asc' } },
        appointments: {
          include: {
            assignedUser: { select: { id: true, name: true, email: true } },
          },
          orderBy: { startsAt: 'asc' },
        },
        internalNotes: { orderBy: { createdAt: 'desc' } },
        proposals: {
          include: {
            sale: true,
            payments: { orderBy: { createdAt: 'desc' } },
            events: {
              include: { user: { select: { id: true, name: true } } },
              orderBy: { createdAt: 'desc' },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        sales: {
          include: { payments: { orderBy: { createdAt: 'desc' } } },
          orderBy: { soldAt: 'desc' },
        },
        documents: {
          include: {
            messageMedia: true,
            requirement: true,
            process: true,
            checklistItem: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        businessProcesses: {
          include: {
            sale: true,
            responsible: { select: { id: true, name: true, email: true } },
            checklist: { orderBy: { position: 'asc' } },
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
  }

  async list(
    scope: OrganizationScope,
    filters: {
      search?: string;
      serviceId?: string;
      pipelineStageId?: string;
      ownerId?: string;
      status?: LeadStatus;
      source?: string;
      automationActive?: boolean;
      dateFrom?: Date;
      dateTo?: Date;
      page: number;
      pageSize: number;
      sort: 'createdAt' | 'updatedAt' | 'nextActionAt';
      direction: 'asc' | 'desc';
    },
  ) {
    const where: Prisma.LeadWhereInput = {
      organizationId: scope.organizationId,
      serviceId: filters.serviceId,
      pipelineStageId: filters.pipelineStageId,
      ownerId: filters.ownerId,
      status: filters.status,
      source: filters.source,
      automationActive: filters.automationActive,
      createdAt:
        filters.dateFrom || filters.dateTo
          ? { gte: filters.dateFrom, lte: filters.dateTo }
          : undefined,
      contact: filters.search
        ? {
            OR: [
              { name: { contains: filters.search, mode: 'insensitive' } },
              { phone: { contains: filters.search } },
            ],
          }
        : undefined,
    };
    const [items, total] = await Promise.all([
      this.client.lead.findMany({
        where,
        include: {
          contact: true,
          service: true,
          pipelineStage: true,
          owner: { select: { id: true, name: true } },
        },
        orderBy: { [filters.sort]: filters.direction },
        skip: (filters.page - 1) * filters.pageSize,
        take: filters.pageSize,
      }),
      this.client.lead.count({ where }),
    ]);
    return { items, total };
  }

  listByPipelineStage(scope: OrganizationScope, pipelineStageId: string) {
    return this.client.lead.findMany({
      where: { organizationId: scope.organizationId, pipelineStageId },
      orderBy: { updatedAt: 'desc' },
    });
  }

  updateStatus(scope: OrganizationScope, id: string, status: LeadStatus) {
    return this.client.lead.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { status },
    });
  }

  update(
    scope: OrganizationScope,
    id: string,
    data: {
      serviceId?: string | null;
      pipelineStageId?: string;
      ownerId?: string | null;
      status?: LeadStatus;
      nextActionAt?: Date | null;
      automationActive?: boolean;
      wonAt?: Date | null;
      lostAt?: Date | null;
      lostReason?: string | null;
    },
  ) {
    return this.client.lead.updateMany({
      where: { id, organizationId: scope.organizationId },
      data,
    });
  }

  upsertQualification(
    scope: OrganizationScope,
    leadId: string,
    data: {
      status?: string;
      answers?: Prisma.InputJsonValue;
      score?: number;
      qualifiedAt?: Date | null;
    },
  ) {
    return this.client.leadQualification.upsert({
      where: { leadId },
      create: { organizationId: scope.organizationId, leadId, ...data },
      update: data,
    });
  }

  recordHistory(
    scope: OrganizationScope,
    leadId: string,
    data: {
      userId?: string;
      action: string;
      before?: Prisma.InputJsonValue;
      after?: Prisma.InputJsonValue;
    },
  ) {
    return this.client.leadHistory.create({
      data: {
        organizationId: scope.organizationId,
        leadId,
        ...data,
      },
    });
  }
}

export class LeadAlertRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      leadId: string;
      category: string;
      severity?: string;
      content: string;
      source?: string;
    },
  ) {
    return this.client.leadAlert.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  resolve(scope: OrganizationScope, id: string) {
    return this.client.leadAlert.updateMany({
      where: { id, organizationId: scope.organizationId, resolvedAt: null },
      data: { resolvedAt: new Date() },
    });
  }
}

export class ConversationRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      contactId: string;
      leadId?: string;
      whatsappInstanceId?: string;
      assignedUserId?: string;
    },
  ) {
    return this.client.conversation.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  findActive(
    scope: OrganizationScope,
    contactId: string,
    whatsappInstanceId: string,
  ) {
    return this.client.conversation.findFirst({
      where: {
        organizationId: scope.organizationId,
        contactId,
        whatsappInstanceId,
        status: { in: ['OPEN', 'PENDING'] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOrCreateActive(
    scope: OrganizationScope,
    data: {
      contactId: string;
      whatsappInstanceId: string;
      leadId?: string;
      lastMessageAt: Date;
    },
  ) {
    const existing = await this.findActive(
      scope,
      data.contactId,
      data.whatsappInstanceId,
    );
    if (existing) {
      return this.client.conversation.update({
        where: { id: existing.id },
        data: {
          lastMessageAt: data.lastMessageAt,
          unreadCount: { increment: 1 },
          leadId: existing.leadId ?? data.leadId,
        },
      });
    }
    try {
      return await this.client.conversation.create({
        data: {
          organizationId: scope.organizationId,
          ...data,
          unreadCount: 1,
        },
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) throw error;
      const concurrent = await this.findActive(
        scope,
        data.contactId,
        data.whatsappInstanceId,
      );
      if (!concurrent) throw error;
      return concurrent;
    }
  }

  updateLastMessage(
    scope: OrganizationScope,
    id: string,
    lastMessageAt: Date | null,
  ) {
    return this.client.conversation.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { lastMessageAt },
    });
  }

  attachLead(scope: OrganizationScope, id: string, leadId: string) {
    return this.client.conversation.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { leadId },
    });
  }

  setAutomationContext(
    scope: OrganizationScope,
    id: string,
    automationContext: Prisma.InputJsonValue | null,
  ) {
    return this.client.conversation.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        automationContext:
          automationContext === null ? Prisma.DbNull : automationContext,
      },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.conversation.findFirst({
      where: { id, organizationId: scope.organizationId },
    });
  }

  acquireAutomationStreamLock(streamKey: string) {
    return this.client
      .$queryRaw(
        Prisma.sql`
        SELECT 1::integer AS locked
        FROM (
          SELECT pg_advisory_xact_lock(hashtextextended(${streamKey}, 0))
        ) acquired
      `,
      )
      .then(() => undefined);
  }

  findByIdWithDetails(scope: OrganizationScope, id: string) {
    return this.client.conversation.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        contact: true,
        whatsappInstance: true,
        lead: true,
      },
    });
  }

  findOutboundPolicyContext(scope: OrganizationScope, id: string) {
    return this.client.conversation.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        contact: {
          include: {
            whatsappConsents: {
              orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
              take: 1,
            },
          },
        },
        whatsappInstance: true,
        messages: {
          where: { direction: 'INBOUND' },
          select: { createdAt: true, providerTimestamp: true },
          orderBy: [
            { providerTimestamp: { sort: 'desc', nulls: 'last' } },
            { createdAt: 'desc' },
          ],
          take: 1,
        },
      },
    });
  }

  listByStatus(scope: OrganizationScope, status: ConversationStatus) {
    return this.client.conversation.findMany({
      where: { organizationId: scope.organizationId, status },
      orderBy: { lastMessageAt: 'desc' },
    });
  }

  list(
    scope: OrganizationScope,
    filters: {
      search?: string;
      status?: ConversationStatus;
      assignedUserId?: string;
      automationState?: string;
      page: number;
      pageSize: number;
    },
  ) {
    return this.client.conversation.findMany({
      where: {
        organizationId: scope.organizationId,
        status: filters.status,
        assignedUserId: filters.assignedUserId,
        automationState: filters.automationState,
        contact: filters.search
          ? {
              OR: [
                { name: { contains: filters.search, mode: 'insensitive' } },
                { phone: { contains: filters.search } },
              ],
            }
          : undefined,
      },
      include: {
        contact: true,
        assignedUser: { select: { id: true, name: true } },
        lead: { include: { service: true, pipelineStage: true } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { lastMessageAt: 'desc' },
      skip: (filters.page - 1) * filters.pageSize,
      take: filters.pageSize,
    });
  }

  count(
    scope: OrganizationScope,
    filters: {
      search?: string;
      status?: ConversationStatus;
      assignedUserId?: string;
      automationState?: string;
    },
  ) {
    return this.client.conversation.count({
      where: {
        organizationId: scope.organizationId,
        status: filters.status,
        assignedUserId: filters.assignedUserId,
        automationState: filters.automationState,
        contact: filters.search
          ? {
              OR: [
                { name: { contains: filters.search, mode: 'insensitive' } },
                { phone: { contains: filters.search } },
              ],
            }
          : undefined,
      },
    });
  }

  details(
    scope: OrganizationScope,
    id: string,
    messagePage = 1,
    messagePageSize = 20,
  ) {
    return this.client.conversation.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        contact: {
          include: {
            whatsappConsents: {
              include: {
                recordedByUser: { select: { id: true, name: true } },
              },
              orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
              take: 10,
            },
          },
        },
        assignedUser: { select: { id: true, name: true } },
        lead: {
          include: {
            service: true,
            pipelineStage: true,
            qualification: true,
          },
        },
        messages: {
          include: {
            media: true,
            createdByUser: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'desc' },
          skip: (messagePage - 1) * messagePageSize,
          take: messagePageSize,
        },
        _count: { select: { messages: true } },
        internalNotes: {
          include: { author: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        },
        appointments: {
          include: {
            service: true,
            assignedUser: { select: { id: true, name: true, email: true } },
          },
          orderBy: { startsAt: 'asc' },
        },
      },
    });
  }

  markRead(scope: OrganizationScope, id: string) {
    return this.client.conversation.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { unreadCount: 0 },
    });
  }

  assign(scope: OrganizationScope, id: string, assignedUserId: string | null) {
    return this.client.conversation.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { assignedUserId },
    });
  }

  updateStatus(
    scope: OrganizationScope,
    id: string,
    status: ConversationStatus,
  ) {
    return this.client.conversation.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { status },
    });
  }

  async transitionAutomation(
    scope: OrganizationScope,
    id: string,
    toState: string,
    data?: {
      userId?: string;
      reason?: string;
      resetFailureCount?: boolean;
      incrementFailureCount?: boolean;
    },
  ) {
    const conversation = await this.findById(scope, id);
    if (!conversation) return null;
    const updated = await this.client.conversation.update({
      where: { id },
      data: {
        automationState: toState,
        automationFailureCount: data?.resetFailureCount
          ? 0
          : data?.incrementFailureCount
            ? { increment: 1 }
            : undefined,
      },
    });
    await this.client.conversationStateTransition.create({
      data: {
        organizationId: scope.organizationId,
        conversationId: id,
        userId: data?.userId,
        fromState: conversation.automationState,
        toState,
        reason: data?.reason,
      },
    });
    return updated;
  }

  pauseAutomation(
    scope: OrganizationScope,
    id: string,
    data: { userId?: string; reason?: string; humanRequest?: boolean },
  ) {
    return this.client.conversation.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        automationState: 'PAUSED',
        automationPausedAt: new Date(),
        automationPausedById: data.userId,
        automationPauseReason: data.reason,
        humanRequestedAt: data.humanRequest ? new Date() : undefined,
        humanRequestReason: data.humanRequest ? data.reason : undefined,
      },
    });
  }

  requestHuman(
    scope: OrganizationScope,
    id: string,
    reason: string,
    userId?: string,
  ) {
    return this.client.conversation.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        automationState: 'WAITING_HUMAN',
        automationPausedAt: new Date(),
        automationPausedById: userId,
        automationPauseReason: reason,
        humanRequestedAt: new Date(),
        humanRequestReason: reason,
      },
    });
  }

  resumeAutomation(scope: OrganizationScope, id: string, state: string) {
    return this.client.conversation.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        automationState: state,
        automationPausedAt: null,
        automationPausedById: null,
        automationPauseReason: null,
        humanRequestedAt: null,
        humanRequestReason: null,
      },
    });
  }

  lastStateTransition(scope: OrganizationScope, id: string) {
    return this.client.conversationStateTransition.findFirst({
      where: { organizationId: scope.organizationId, conversationId: id },
      orderBy: { createdAt: 'desc' },
    });
  }

  addNote(
    scope: OrganizationScope,
    data: {
      conversationId?: string;
      leadId?: string;
      authorId: string;
      content: string;
    },
  ) {
    return this.client.internalNote.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  findNote(scope: OrganizationScope, id: string) {
    return this.client.internalNote.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: { revisions: { orderBy: { createdAt: 'desc' } } },
    });
  }

  async editNote(
    scope: OrganizationScope,
    id: string,
    editorId: string,
    content: string,
  ) {
    const note = await this.findNote(scope, id);
    if (!note) return null;
    await this.client.internalNoteRevision.create({
      data: {
        organizationId: scope.organizationId,
        noteId: id,
        editorId,
        previousContent: note.content,
      },
    });
    return this.client.internalNote.update({
      where: { id },
      data: { content, editedAt: new Date() },
    });
  }
}

export class NotificationRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      userId: string;
      type: string;
      entityType: string;
      entityId: string;
      title: string;
    },
  ) {
    return this.client.notification.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  createMany(
    scope: OrganizationScope,
    input: {
      userIds: string[];
      type: string;
      entityType: string;
      entityId: string;
      title: string;
    },
  ) {
    return this.client.notification.createMany({
      data: input.userIds.map((userId) => ({
        organizationId: scope.organizationId,
        userId,
        type: input.type,
        entityType: input.entityType,
        entityId: input.entityId,
        title: input.title,
      })),
    });
  }

  listForUser(scope: OrganizationScope, userId: string) {
    return this.client.notification.findMany({
      where: { organizationId: scope.organizationId, userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  markRead(scope: OrganizationScope, userId: string, id: string) {
    return this.client.notification.updateMany({
      where: { id, organizationId: scope.organizationId, userId },
      data: { readAt: new Date() },
    });
  }
}

export class MessageRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      conversationId: string;
      direction: MessageDirection;
      providerMessageId?: string;
      clientMessageId?: string;
      createdByUserId?: string;
      whatsappInstanceId?: string;
      type?: MessageType;
      status?: 'PENDING' | 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
      content?: string;
      rawPayload?: Prisma.InputJsonValue;
      providerTimestamp?: Date;
      sentAt?: Date;
    },
  ) {
    return this.client.message.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  async updateProviderStatus(
    scope: OrganizationScope,
    providerMessageId: string,
    status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED',
    occurredAt: Date,
    failureCode?: string,
  ) {
    const allowedCurrentStatuses = {
      SENT: ['PENDING', 'QUEUED', 'SENT'],
      DELIVERED: ['PENDING', 'QUEUED', 'SENT', 'DELIVERED'],
      READ: ['PENDING', 'QUEUED', 'SENT', 'DELIVERED', 'READ'],
      FAILED: ['PENDING', 'QUEUED', 'SENT'],
    } as const;
    const result = await this.client.message.updateMany({
      where: {
        organizationId: scope.organizationId,
        providerMessageId,
        status: { in: [...allowedCurrentStatuses[status]] },
      },
      data: {
        status,
        sentAt: status === 'SENT' ? occurredAt : undefined,
        deliveredAt: status === 'DELIVERED' ? occurredAt : undefined,
        readAt: status === 'READ' ? occurredAt : undefined,
        failedAt: status === 'FAILED' ? occurredAt : undefined,
        failureCode: status === 'FAILED' ? failureCode : undefined,
      },
    });
    return { ...result, invalidTransition: result.count === 0 };
  }

  async markSent(
    scope: OrganizationScope,
    id: string,
    providerMessageId: string,
    sentAt: Date,
  ) {
    await this.client.message.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { providerMessageId, sentAt },
    });
    return this.client.message.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        OR: [
          { status: { in: ['PENDING', 'QUEUED', 'SENT'] } },
          { status: 'FAILED', failureCode: 'META_DELIVERY_UNCERTAIN' },
        ],
      },
      data: { status: 'SENT', failedAt: null, failureCode: null },
    });
  }

  markFailed(scope: OrganizationScope, id: string, failureCode: string) {
    return this.client.message.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        status: { notIn: ['DELIVERED', 'READ'] },
        ...(failureCode === 'META_DELIVERY_UNCERTAIN'
          ? { providerMessageId: null }
          : {}),
      },
      data: {
        status: 'FAILED',
        failedAt: new Date(),
        failureCode: failureCode.slice(0, 255),
      },
    });
  }

  markQueuedForRetry(scope: OrganizationScope, id: string) {
    return this.client.message.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        status: 'FAILED',
      },
      data: {
        status: 'QUEUED',
        failedAt: null,
        failureCode: null,
      },
    });
  }

  findByProviderMessageId(scope: OrganizationScope, providerMessageId: string) {
    return this.client.message.findUnique({
      where: {
        organizationId_providerMessageId: {
          organizationId: scope.organizationId,
          providerMessageId,
        },
      },
    });
  }

  findByClientMessageId(scope: OrganizationScope, clientMessageId: string) {
    return this.client.message.findUnique({
      where: {
        organizationId_clientMessageId: {
          organizationId: scope.organizationId,
          clientMessageId,
        },
      },
    });
  }

  findInboundById(scope: OrganizationScope, id: string) {
    return this.client.message.findFirst({
      where: {
        id,
        organizationId: scope.organizationId,
        direction: 'INBOUND',
      },
    });
  }

  deleteInbound(scope: OrganizationScope, id: string) {
    return this.client.message.deleteMany({
      where: {
        id,
        organizationId: scope.organizationId,
        direction: 'INBOUND',
      },
    });
  }

  findLatestForConversation(scope: OrganizationScope, conversationId: string) {
    return this.client.message.findFirst({
      where: { organizationId: scope.organizationId, conversationId },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  findOutboundPolicyContext(scope: OrganizationScope, id: string) {
    return this.client.message.findFirst({
      where: {
        id,
        organizationId: scope.organizationId,
        direction: 'OUTBOUND',
      },
      include: {
        whatsappInstance: true,
        conversation: {
          include: {
            contact: {
              include: {
                whatsappConsents: {
                  orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
                  take: 1,
                },
              },
            },
            messages: {
              where: { direction: 'INBOUND' },
              select: { createdAt: true, providerTimestamp: true },
              orderBy: [
                { providerTimestamp: { sort: 'desc', nulls: 'last' } },
                { createdAt: 'desc' },
              ],
              take: 1,
            },
          },
        },
      },
    });
  }

  listForConversation(scope: OrganizationScope, conversationId: string) {
    return this.client.message.findMany({
      where: { organizationId: scope.organizationId, conversationId },
      orderBy: { createdAt: 'asc' },
    });
  }
}

export class MessageMediaRepository {
  constructor(private readonly client: DatabaseClient) {}

  create(
    scope: OrganizationScope,
    data: {
      messageId: string;
      providerMediaId?: string;
      url?: string;
      storageKey?: string;
      status?: string;
      mimeType: string;
      fileName?: string;
      sizeBytes?: number;
      errorCode?: string;
      sha256?: string;
      source?: string;
    },
  ) {
    return this.client.messageMedia.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  update(
    scope: OrganizationScope,
    id: string,
    data: {
      url?: string | null;
      storageKey?: string | null;
      status?: string;
      sizeBytes?: number;
      sha256?: string;
      errorCode?: string | null;
    },
  ) {
    return this.client.messageMedia.updateMany({
      where: { id, organizationId: scope.organizationId },
      data,
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.messageMedia.findFirst({
      where: { id, organizationId: scope.organizationId },
    });
  }

  findForLead(scope: OrganizationScope, id: string, leadId: string) {
    return this.client.messageMedia.findFirst({
      where: {
        id,
        organizationId: scope.organizationId,
        message: { conversation: { leadId } },
      },
    });
  }
}

export class AppointmentRepository {
  constructor(private readonly client: DatabaseClient) {}

  acquireOrganizationLock(organizationId: string) {
    return this.client
      .$queryRaw(
        Prisma.sql`
          SELECT 1::integer AS locked
          FROM (
            SELECT pg_advisory_xact_lock(
              hashtextextended(${`appointments:${organizationId}`}, 0)
            )
          ) acquired
        `,
      )
      .then(() => undefined);
  }

  list(
    scope: OrganizationScope,
    filters: {
      from: Date;
      to: Date;
      status?: AppointmentStatus;
    },
  ) {
    return this.client.appointment.findMany({
      where: {
        organizationId: scope.organizationId,
        startsAt: { gte: filters.from, lt: filters.to },
        status: filters.status,
      },
      include: {
        contact: true,
        service: true,
        lead: { select: { id: true, status: true } },
        conversation: { select: { id: true, status: true } },
        assignedUser: { select: { id: true, name: true, email: true } },
      },
      orderBy: { startsAt: 'asc' },
      take: 500,
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.appointment.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: {
        contact: true,
        service: true,
        lead: true,
        conversation: { include: { whatsappInstance: true } },
        assignedUser: { select: { id: true, name: true, email: true } },
      },
    });
  }

  findLatestScheduledForConversation(
    scope: OrganizationScope,
    conversationId: string,
  ) {
    return this.client.appointment.findFirst({
      where: {
        organizationId: scope.organizationId,
        conversationId,
        status: 'SCHEDULED',
      },
      include: {
        contact: true,
        service: true,
        conversation: { include: { whatsappInstance: true } },
        assignedUser: { select: { id: true, name: true, email: true } },
      },
      orderBy: { startsAt: 'desc' },
    });
  }

  listScheduledBetween(
    scope: OrganizationScope,
    startsBefore: Date,
    endsAfter: Date,
  ) {
    return this.client.appointment.findMany({
      where: {
        organizationId: scope.organizationId,
        status: 'SCHEDULED',
        startsAt: { lt: startsBefore },
        endsAt: { gt: endsAfter },
      },
      orderBy: { startsAt: 'asc' },
    });
  }

  findConflict(
    scope: OrganizationScope,
    startsAt: Date,
    endsAt: Date,
    excludeId?: string,
  ) {
    return this.client.appointment.findFirst({
      where: {
        organizationId: scope.organizationId,
        id: excludeId ? { not: excludeId } : undefined,
        status: 'SCHEDULED',
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt },
      },
    });
  }

  create(
    scope: OrganizationScope,
    data: {
      leadId: string;
      conversationId: string;
      contactId: string;
      serviceId: string;
      assignedUserId?: string;
      startsAt: Date;
      endsAt: Date;
      timezone: string;
      source?: string;
      meetingUrl?: string;
      meetingLocation?: string;
      notes?: string;
    },
  ) {
    return this.client.appointment.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  setCalendarEvent(
    scope: OrganizationScope,
    id: string,
    data: {
      externalCalendarEventId: string;
      meetingUrl?: string | null;
      meetingLocation?: string | null;
    },
  ) {
    return this.client.appointment.update({
      where: { id, organizationId: scope.organizationId },
      data,
    });
  }

  reschedule(
    scope: OrganizationScope,
    id: string,
    data: { startsAt: Date; endsAt: Date },
  ) {
    return this.client.appointment.update({
      where: { id, organizationId: scope.organizationId },
      data: {
        ...data,
        canceledAt: null,
        cancellationReason: null,
      },
    });
  }

  cancel(scope: OrganizationScope, id: string, reason?: string) {
    return this.client.appointment.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        status: 'SCHEDULED',
      },
      data: {
        status: 'CANCELED',
        canceledAt: new Date(),
        cancellationReason: reason,
      },
    });
  }

  complete(
    scope: OrganizationScope,
    id: string,
    status: 'COMPLETED' | 'NO_SHOW',
  ) {
    return this.client.appointment.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        status: 'SCHEDULED',
      },
      data: { status, completedAt: new Date() },
    });
  }

  assign(scope: OrganizationScope, id: string, assignedUserId: string | null) {
    return this.client.appointment.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: { assignedUserId },
    });
  }
}

export class FollowUpRepository {
  constructor(private readonly client: DatabaseClient) {}

  list(
    scope: OrganizationScope,
    filters: {
      status?:
        'PENDING' | 'PROCESSING' | 'QUEUED' | 'SENT' | 'CANCELED' | 'FAILED';
      leadId?: string;
      conversationId?: string;
    } = {},
  ) {
    return this.client.followUp.findMany({
      where: {
        organizationId: scope.organizationId,
        status: filters.status,
        leadId: filters.leadId,
        conversationId: filters.conversationId,
      },
      include: {
        sequence: true,
        lead: { include: { contact: true } },
        conversation: { include: { contact: true } },
      },
      orderBy: { scheduledAt: 'asc' },
    });
  }

  findDue(scope: OrganizationScope, now = new Date()) {
    return this.client.followUp.findMany({
      where: {
        organizationId: scope.organizationId,
        status: 'PENDING',
        scheduledAt: { lte: now },
      },
      orderBy: { scheduledAt: 'asc' },
    });
  }

  markSent(scope: OrganizationScope, id: string) {
    return this.client.followUp.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        status: 'SENT',
        completedAt: new Date(),
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      },
    });
  }

  async cancelById(scope: OrganizationScope, id: string, reason: string) {
    const followUp = await this.client.followUp.findFirst({
      where: { id, organizationId: scope.organizationId },
      select: { messageId: true },
    });
    const result = await this.client.followUp.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        status: { in: ['PENDING', 'PROCESSING', 'QUEUED'] },
      },
      data: {
        status: 'CANCELED',
        completedAt: new Date(),
        lockedAt: null,
        lockedBy: null,
        cancellationReason: reason,
      },
    });
    if (result.count && followUp?.messageId) {
      await this.client.outboxMessage.updateMany({
        where: {
          messageId: followUp.messageId,
          status: { in: ['PENDING', 'PROCESSING'] },
        },
        data: { status: 'CANCELED', processedAt: new Date() },
      });
    }
    return result;
  }

  async cancelPendingForConversation(
    scope: OrganizationScope,
    conversationId: string,
    reason: string,
    purpose?: string,
  ) {
    const where: Prisma.FollowUpWhereInput = {
      organizationId: scope.organizationId,
      conversationId,
      purpose,
      status: { in: ['PENDING', 'PROCESSING', 'QUEUED'] },
    };
    const queued = await this.client.followUp.findMany({
      where,
      select: { messageId: true },
    });
    const result = await this.client.followUp.updateMany({
      where: {
        ...where,
      },
      data: {
        status: 'CANCELED',
        completedAt: new Date(),
        cancellationReason: reason,
      },
    });
    const messageIds = queued.flatMap((item) =>
      item.messageId ? [item.messageId] : [],
    );
    if (messageIds.length) {
      await this.client.outboxMessage.updateMany({
        where: {
          messageId: { in: messageIds },
          status: { in: ['PENDING', 'PROCESSING'] },
        },
        data: { status: 'CANCELED', processedAt: new Date() },
      });
    }
    return result;
  }

  cancelPendingForLead(
    scope: OrganizationScope,
    leadId: string,
    reason: string,
    purpose?: string,
  ) {
    return this.client.followUp.updateMany({
      where: {
        organizationId: scope.organizationId,
        leadId,
        purpose,
        status: { in: ['PENDING', 'PROCESSING', 'QUEUED'] },
      },
      data: {
        status: 'CANCELED',
        completedAt: new Date(),
        cancellationReason: reason,
      },
    });
  }

  schedule(
    scope: OrganizationScope,
    data: {
      leadId?: string;
      conversationId: string;
      assignedUserId?: string;
      appointmentId?: string;
      purpose?: string;
      deduplicationKey?: string;
      sequenceId?: string;
      stepPosition?: number;
      scheduledAt: Date;
      content?: string;
    },
  ) {
    const update = {
      leadId: data.leadId,
      assignedUserId: data.assignedUserId,
      appointmentId: data.appointmentId,
      purpose: data.purpose,
      scheduledAt: data.scheduledAt,
      content: data.content,
      status: 'PENDING' as const,
      messageId: null,
      completedAt: null,
      cancellationReason: null,
      attempts: 0,
      lockedAt: null,
      lockedBy: null,
      lastError: null,
    };
    if (data.deduplicationKey) {
      return this.client.followUp.upsert({
        where: { deduplicationKey: data.deduplicationKey },
        create: { organizationId: scope.organizationId, ...data },
        update,
      });
    }
    if (data.sequenceId && data.stepPosition !== undefined) {
      return this.client.followUp.upsert({
        where: {
          conversationId_sequenceId_stepPosition: {
            conversationId: data.conversationId,
            sequenceId: data.sequenceId,
            stepPosition: data.stepPosition,
          },
        },
        create: { organizationId: scope.organizationId, ...data },
        update,
      });
    }
    return this.client.followUp.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  claimNextDue(workerId: string) {
    return this.client
      .$queryRaw<
        Array<{
          id: string;
          organizationId: string;
          leadId: string | null;
          conversationId: string | null;
          sequenceId: string | null;
          stepPosition: number | null;
          content: string | null;
          purpose: string;
          attempts: number;
          maxAttempts: number;
        }>
      >(
        Prisma.sql`
      UPDATE "FollowUp"
      SET
        "status" = 'PROCESSING',
        "lockedAt" = NOW(),
        "lockedBy" = ${workerId},
        "attempts" = "attempts" + 1,
        "updatedAt" = NOW()
      WHERE "id" = (
        SELECT "id"
        FROM "FollowUp"
        WHERE (
            "status" = 'PENDING'
            OR (
              "status" = 'PROCESSING'
              AND "lockedAt" < NOW() - INTERVAL '5 minutes'
            )
          )
          AND "scheduledAt" <= NOW()
        ORDER BY "scheduledAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING
        "id", "organizationId", "leadId", "conversationId", "sequenceId",
        "stepPosition", "content", "purpose", "attempts", "maxAttempts"
    `,
      )
      .then((rows) => rows[0] ?? null);
  }

  markFailedAttempt(
    id: string,
    attempts: number,
    maxAttempts: number,
    error: string,
  ) {
    const terminal = attempts >= maxAttempts;
    return this.client.followUp.update({
      where: { id },
      data: {
        status: terminal ? 'FAILED' : 'PENDING',
        scheduledAt: terminal
          ? undefined
          : new Date(Date.now() + Math.min(3_600_000, 1_000 * 2 ** attempts)),
        lockedAt: null,
        lockedBy: null,
        lastError: error.slice(0, 2_000),
      },
    });
  }

  reschedule(scope: OrganizationScope, id: string, scheduledAt: Date) {
    return this.client.followUp.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        status: 'PENDING',
        scheduledAt,
        lockedAt: null,
        lockedBy: null,
      },
    });
  }

  markQueued(scope: OrganizationScope, id: string, messageId: string) {
    return this.client.followUp.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        status: 'PROCESSING',
      },
      data: {
        status: 'QUEUED',
        messageId,
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      },
    });
  }

  findByMessageId(scope: OrganizationScope, messageId: string) {
    return this.client.followUp.findFirst({
      where: { organizationId: scope.organizationId, messageId },
    });
  }

  async completeDeliveryForMessage(
    scope: OrganizationScope,
    messageId: string,
  ) {
    const followUp = await this.client.followUp.findFirst({
      where: {
        organizationId: scope.organizationId,
        messageId,
        status: 'QUEUED',
      },
      include: {
        sequence: { include: { steps: { orderBy: { position: 'asc' } } } },
      },
    });
    if (!followUp) return null;
    await this.client.followUp.update({
      where: { id: followUp.id },
      data: { status: 'SENT', completedAt: new Date(), lastError: null },
    });
    if (followUp.purpose !== 'LEAD_NURTURE') return followUp;
    const nextStep = followUp.sequence?.steps.find(
      (step) => step.position > (followUp.stepPosition ?? 0),
    );
    if (nextStep && followUp.sequence && followUp.conversationId) {
      const scheduledAt = new Date(Date.now() + nextStep.delayMinutes * 60_000);
      await this.schedule(scope, {
        conversationId: followUp.conversationId,
        leadId: followUp.leadId ?? undefined,
        assignedUserId: followUp.assignedUserId ?? undefined,
        sequenceId: followUp.sequence.id,
        stepPosition: nextStep.position,
        scheduledAt,
        purpose: 'LEAD_NURTURE',
      });
      if (followUp.leadId) {
        await this.client.lead.updateMany({
          where: { id: followUp.leadId, organizationId: scope.organizationId },
          data: { nextActionAt: scheduledAt },
        });
      }
    } else if (followUp.leadId) {
      await this.client.lead.updateMany({
        where: { id: followUp.leadId, organizationId: scope.organizationId },
        data: { nextActionAt: null },
      });
    }
    return followUp;
  }

  markDeliveryFailedForMessage(
    scope: OrganizationScope,
    messageId: string,
    error: string,
  ) {
    return this.client.followUp.updateMany({
      where: {
        organizationId: scope.organizationId,
        messageId,
        status: 'QUEUED',
      },
      data: {
        status: 'FAILED',
        completedAt: new Date(),
        lastError: error.slice(0, 2_000),
      },
    });
  }

  async cancelPendingForAppointment(
    scope: OrganizationScope,
    appointmentId: string,
    reason: string,
  ) {
    const where: Prisma.FollowUpWhereInput = {
      organizationId: scope.organizationId,
      appointmentId,
      status: { in: ['PENDING', 'PROCESSING', 'QUEUED'] },
    };
    const queued = await this.client.followUp.findMany({
      where,
      select: { messageId: true },
    });
    const result = await this.client.followUp.updateMany({
      where,
      data: {
        status: 'CANCELED',
        completedAt: new Date(),
        cancellationReason: reason,
        lockedAt: null,
        lockedBy: null,
      },
    });
    const messageIds = queued.flatMap((item) =>
      item.messageId ? [item.messageId] : [],
    );
    if (messageIds.length) {
      await this.client.outboxMessage.updateMany({
        where: {
          messageId: { in: messageIds },
          status: { in: ['PENDING', 'PROCESSING'] },
        },
        data: { status: 'CANCELED', processedAt: new Date() },
      });
    }
    return result;
  }
}

export class FollowUpSequenceRepository {
  constructor(private readonly client: DatabaseClient) {}

  list(scope: OrganizationScope) {
    return this.client.followUpSequence.findMany({
      where: { organizationId: scope.organizationId },
      include: { steps: { orderBy: { position: 'asc' } } },
      orderBy: { name: 'asc' },
    });
  }

  findActive(scope: OrganizationScope) {
    return this.client.followUpSequence.findFirst({
      where: { organizationId: scope.organizationId, isActive: true },
      include: { steps: { orderBy: { position: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  findById(scope: OrganizationScope, id: string) {
    return this.client.followUpSequence.findFirst({
      where: { id, organizationId: scope.organizationId },
      include: { steps: { orderBy: { position: 'asc' } } },
    });
  }

  create(
    scope: OrganizationScope,
    data: {
      name: string;
      isActive?: boolean;
      eligibleStages?: Prisma.InputJsonValue;
      steps: Array<{
        position: number;
        delayMinutes: number;
        templateCode: string;
      }>;
    },
  ) {
    const { steps, ...sequence } = data;
    return this.client.followUpSequence.create({
      data: {
        organizationId: scope.organizationId,
        ...sequence,
        steps: { create: steps },
      },
      include: { steps: { orderBy: { position: 'asc' } } },
    });
  }
}

export class OutboxRepository {
  constructor(private readonly client: DatabaseClient) {}

  enqueue(
    scope: OrganizationScope,
    data: {
      type: string;
      payload: Prisma.InputJsonValue;
      conversationId?: string;
      messageId?: string;
      availableAt?: Date;
      maxAttempts?: number;
    },
  ) {
    return this.client.outboxMessage.create({
      data: { organizationId: scope.organizationId, ...data },
    });
  }

  findDeadLetterOcrForDocument(scope: OrganizationScope, documentId: string) {
    return this.client.outboxMessage.findFirst({
      where: {
        organizationId: scope.organizationId,
        type: 'OCR_PROCESS',
        status: 'DEAD_LETTER',
        payload: { path: ['documentId'], equals: documentId },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  claimNext(workerId: string) {
    return this.client
      .$queryRaw<
        Array<{
          id: string;
          organizationId: string;
          conversationId: string | null;
          messageId: string | null;
          type: string;
          payload: Prisma.JsonValue;
          attempts: number;
          maxAttempts: number;
        }>
      >(
        Prisma.sql`
      UPDATE "OutboxMessage"
      SET
        "status" = 'PROCESSING',
        "lockedAt" = NOW(),
        "lockedBy" = ${workerId},
        "attempts" = "attempts" + 1,
        "updatedAt" = NOW()
      WHERE "id" = (
        SELECT "id"
        FROM "OutboxMessage"
        WHERE (
            "status" IN ('PENDING', 'FAILED')
            OR (
              "status" = 'PROCESSING'
              AND "lockedAt" < NOW() - INTERVAL '5 minutes'
            )
          )
          AND "availableAt" <= NOW()
        ORDER BY "availableAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING
        "id",
        "organizationId",
        "conversationId",
        "messageId",
        "type",
        "payload",
        "attempts",
        "maxAttempts"
    `,
      )
      .then((rows) => rows[0] ?? null);
  }

  markCompleted(id: string) {
    return this.client.outboxMessage.update({
      where: { id },
      data: {
        status: 'SENT',
        processedAt: new Date(),
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      },
    });
  }

  markCanceled(id: string) {
    return this.client.outboxMessage.update({
      where: { id },
      data: {
        status: 'CANCELED',
        processedAt: new Date(),
        lockedAt: null,
        lockedBy: null,
      },
    });
  }

  markAttemptFailed(
    id: string,
    attempts: number,
    maxAttempts: number,
    error: string,
    retryable: boolean,
    baseBackoffMs = 1_000,
    retryAfterMs = 0,
  ) {
    const deadLetter = !retryable || attempts >= maxAttempts;
    const backoffMs = Math.max(
      retryAfterMs,
      Math.min(60 * 60 * 1_000, baseBackoffMs * 2 ** attempts),
    );
    return this.client.outboxMessage.update({
      where: { id },
      data: {
        status: deadLetter ? 'DEAD_LETTER' : 'FAILED',
        availableAt: deadLetter ? undefined : new Date(Date.now() + backoffMs),
        lockedAt: null,
        lockedBy: null,
        lastError: error.slice(0, 2_000),
      },
    });
  }

  requeue(scope: OrganizationScope, id: string) {
    return this.client.outboxMessage.updateMany({
      where: {
        id,
        organizationId: scope.organizationId,
        status: 'DEAD_LETTER',
      },
      data: {
        status: 'PENDING',
        attempts: 0,
        availableAt: new Date(),
        processedAt: null,
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      },
    });
  }

  requeueByMessageId(scope: OrganizationScope, messageId: string) {
    return this.client.outboxMessage.updateMany({
      where: {
        messageId,
        organizationId: scope.organizationId,
        status: 'DEAD_LETTER',
        message: { status: 'FAILED' },
      },
      data: {
        status: 'PENDING',
        attempts: 0,
        availableAt: new Date(),
        processedAt: null,
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      },
    });
  }

  listDeadLetters(scope: OrganizationScope, take = 100) {
    return this.client.outboxMessage.findMany({
      where: {
        organizationId: scope.organizationId,
        status: 'DEAD_LETTER',
      },
      select: {
        id: true,
        conversationId: true,
        messageId: true,
        type: true,
        status: true,
        attempts: true,
        maxAttempts: true,
        lastError: true,
        createdAt: true,
        updatedAt: true,
        message: {
          select: {
            id: true,
            status: true,
            failureCode: true,
            content: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: Math.min(take, 500),
    });
  }

  claimAvailable(scope: OrganizationScope, now = new Date()) {
    return this.client.outboxMessage.findMany({
      where: {
        organizationId: scope.organizationId,
        status: 'PENDING',
        availableAt: { lte: now },
      },
      orderBy: { availableAt: 'asc' },
    });
  }

  updateStatus(
    scope: OrganizationScope,
    id: string,
    status: OutboxStatus,
    lastError?: string,
  ) {
    return this.client.outboxMessage.updateMany({
      where: { id, organizationId: scope.organizationId },
      data: {
        status,
        lastError,
        processedAt: status === 'SENT' ? new Date() : undefined,
      },
    });
  }
}

export class DashboardRepository {
  constructor(private readonly client: DatabaseClient) {}

  async summary(scope: OrganizationScope, range: { from: Date; to: Date }) {
    const createdAt = { gte: range.from, lte: range.to };
    const [
      newLeads,
      qualifiedLeads,
      awaitingHuman,
      awaitingReturn,
      overdueFollowUps,
      unansweredConversations,
      wonLeads,
      lostLeads,
      pendingDocuments,
      stalledProcesses,
    ] = await Promise.all([
      this.client.lead.count({
        where: { organizationId: scope.organizationId, createdAt },
      }),
      this.client.lead.count({
        where: {
          organizationId: scope.organizationId,
          status: 'QUALIFIED',
          updatedAt: createdAt,
        },
      }),
      this.client.conversation.count({
        where: {
          organizationId: scope.organizationId,
          automationState: 'WAITING_HUMAN',
          status: { not: 'CLOSED' },
        },
      }),
      this.client.lead.count({
        where: {
          organizationId: scope.organizationId,
          status: 'NURTURING',
        },
      }),
      this.client.followUp.count({
        where: {
          organizationId: scope.organizationId,
          status: 'PENDING',
          scheduledAt: { lt: new Date() },
        },
      }),
      this.client.conversation.count({
        where: {
          organizationId: scope.organizationId,
          unreadCount: { gt: 0 },
          status: { not: 'CLOSED' },
        },
      }),
      this.client.lead.count({
        where: {
          organizationId: scope.organizationId,
          status: 'WON',
          wonAt: createdAt,
        },
      }),
      this.client.lead.count({
        where: {
          organizationId: scope.organizationId,
          status: 'LOST',
          lostAt: createdAt,
        },
      }),
      this.client.processChecklistItem.count({
        where: {
          organizationId: scope.organizationId,
          isRequired: true,
          status: { in: ['PENDING', 'REQUESTED', 'RECEIVED', 'REJECTED'] },
        },
      }),
      this.client.businessProcess.count({
        where: {
          organizationId: scope.organizationId,
          status: { notIn: ['COMPLETED', 'CANCELED'] },
          lastActivityAt: {
            lt: new Date(Date.now() - 3 * 24 * 60 * 60_000),
          },
        },
      }),
    ]);
    return {
      newLeads,
      qualifiedLeads,
      awaitingHuman,
      awaitingReturn,
      overdueFollowUps,
      unansweredConversations,
      wonLeads,
      lostLeads,
      pendingDocuments,
      stalledProcesses,
      updatedAt: new Date(),
    };
  }

  async funnel(
    scope: OrganizationScope,
    filters: {
      from: Date;
      to: Date;
      serviceId?: string;
      ownerId?: string;
    },
  ) {
    const where: Prisma.LeadWhereInput = {
      organizationId: scope.organizationId,
      serviceId: filters.serviceId,
      ownerId: filters.ownerId,
      createdAt: { gte: filters.from, lte: filters.to },
    };
    const [stageCounts, stageDefinitions, status, lossReasons] =
      await Promise.all([
        this.client.lead.groupBy({
          by: ['pipelineStageId'],
          where,
          _count: { _all: true },
        }),
        this.client.pipelineStage.findMany({
          where: { organizationId: scope.organizationId },
          select: { id: true, name: true, position: true },
          orderBy: { position: 'asc' },
        }),
        this.client.lead.groupBy({
          by: ['status'],
          where,
          _count: { _all: true },
        }),
        this.client.lead.groupBy({
          by: ['lostReason'],
          where: { ...where, status: 'LOST' },
          _count: { _all: true },
        }),
      ]);
    const total = status.reduce((sum, item) => sum + item._count._all, 0);
    const won = status.find((item) => item.status === 'WON')?._count._all ?? 0;
    return {
      stages: stageDefinitions.map((stage) => ({
        ...stage,
        count:
          stageCounts.find((item) => item.pipelineStageId === stage.id)?._count
            ._all ?? 0,
      })),
      statuses: status,
      lossReasons,
      total,
      conversionRate: total ? won / total : 0,
    };
  }

  responseTimes(scope: OrganizationScope, range: { from: Date; to: Date }) {
    return this.client.$queryRaw<
      Array<{
        userId: string | null;
        userName: string | null;
        responses: bigint;
        averageSeconds: number | null;
        overLimit: bigint;
      }>
    >(Prisma.sql`
      WITH response_pairs AS (
        SELECT
          inbound."conversationId",
          response."createdByUserId" AS "userId",
          EXTRACT(EPOCH FROM (response."createdAt" - inbound."createdAt")) AS seconds
        FROM "Message" inbound
        JOIN LATERAL (
          SELECT outbound."createdAt", outbound."createdByUserId"
          FROM "Message" outbound
          WHERE outbound."organizationId" = inbound."organizationId"
            AND outbound."conversationId" = inbound."conversationId"
            AND outbound."direction" = 'OUTBOUND'
            AND outbound."createdByUserId" IS NOT NULL
            AND outbound."createdAt" > inbound."createdAt"
          ORDER BY outbound."createdAt"
          LIMIT 1
        ) response ON TRUE
        WHERE inbound."organizationId" = ${scope.organizationId}::uuid
          AND inbound."direction" = 'INBOUND'
          AND inbound."createdAt" BETWEEN ${range.from} AND ${range.to}
      )
      SELECT
        pairs."userId",
        users."name" AS "userName",
        COUNT(*) AS responses,
        AVG(pairs.seconds)::float AS "averageSeconds",
        COUNT(*) FILTER (WHERE pairs.seconds > 900) AS "overLimit"
      FROM response_pairs pairs
      LEFT JOIN "User" users ON users."id" = pairs."userId"
      GROUP BY pairs."userId", users."name"
      ORDER BY "averageSeconds" ASC
    `);
  }

  async operationalMetrics(scope: OrganizationScope) {
    const [
      webhook,
      messageStatuses,
      outboxStatuses,
      overdueJobs,
      waitingHuman,
      failedFollowUps,
      webhookStatuses,
      followUpStatuses,
      scheduledAppointments,
      webhookTiming,
    ] = await Promise.all([
      this.client.processedWebhookEvent.aggregate({
        where: { organizationId: scope.organizationId },
        _count: { _all: true },
        _sum: { duplicateCount: true },
      }),
      this.client.message.groupBy({
        by: ['status'],
        where: { organizationId: scope.organizationId },
        _count: { _all: true },
      }),
      this.client.outboxMessage.groupBy({
        by: ['status'],
        where: { organizationId: scope.organizationId },
        _count: { _all: true },
        _sum: { attempts: true },
      }),
      this.client.followUp.count({
        where: {
          organizationId: scope.organizationId,
          status: 'PENDING',
          scheduledAt: { lt: new Date() },
        },
      }),
      this.client.conversation.count({
        where: {
          organizationId: scope.organizationId,
          automationState: 'WAITING_HUMAN',
          status: { not: 'CLOSED' },
        },
      }),
      this.client.followUp.count({
        where: { organizationId: scope.organizationId, status: 'FAILED' },
      }),
      this.client.processedWebhookEvent.groupBy({
        by: ['status'],
        where: { organizationId: scope.organizationId },
        _count: { _all: true },
      }),
      this.client.followUp.groupBy({
        by: ['status'],
        where: { organizationId: scope.organizationId },
        _count: { _all: true },
      }),
      this.client.appointment.count({
        where: {
          organizationId: scope.organizationId,
          status: 'SCHEDULED',
          startsAt: {
            gte: new Date(),
            lte: new Date(Date.now() + 7 * 24 * 60 * 60_000),
          },
        },
      }),
      this.client.$queryRaw<Array<{ averageMs: number | null }>>(Prisma.sql`
        SELECT AVG(
          EXTRACT(EPOCH FROM ("processingCompletedAt" - "processingStartedAt")) * 1000
        )::float AS "averageMs"
        FROM "ProcessedWebhookEvent"
        WHERE "organizationId" = ${scope.organizationId}::uuid
          AND "processingCompletedAt" IS NOT NULL
          AND "processingStartedAt" IS NOT NULL
      `),
    ]);
    return {
      webhooksReceived: webhook._count._all,
      webhooksDuplicated: webhook._sum.duplicateCount ?? 0,
      messages: Object.fromEntries(
        messageStatuses.map((item) => [item.status, item._count._all]),
      ),
      outbox: Object.fromEntries(
        outboxStatuses.map((item) => [
          item.status,
          { count: item._count._all, attempts: item._sum.attempts ?? 0 },
        ]),
      ),
      overdueJobs,
      waitingHuman,
      failedFollowUps,
      webhooks: Object.fromEntries(
        webhookStatuses.map((item) => [item.status, item._count._all]),
      ),
      followUps: Object.fromEntries(
        followUpStatuses.map((item) => [item.status, item._count._all]),
      ),
      scheduledAppointments,
      averageWebhookProcessingMs: webhookTiming[0]?.averageMs ?? null,
      collectedAt: new Date(),
    };
  }
}

export class ProcessedWebhookRepository {
  constructor(private readonly client: DatabaseClient) {}

  async recordIfNew(
    scope: OrganizationScope,
    data: {
      provider: string;
      externalEventId: string;
      eventType: string;
      streamKey?: string;
      normalizedEvent?: Prisma.InputJsonValue;
      payload?: Prisma.InputJsonValue;
    },
  ): Promise<{ inserted: boolean; duplicateCount: number }> {
    try {
      const event = await this.client.processedWebhookEvent.create({
        data: { organizationId: scope.organizationId, ...data },
      });
      return { inserted: true, duplicateCount: event.duplicateCount };
    } catch (error) {
      if (!this.isUniqueConstraintError(error)) throw error;
      const event = await this.client.processedWebhookEvent.update({
        where: {
          provider_externalEventId: {
            provider: data.provider,
            externalEventId: data.externalEventId,
          },
        },
        data: {
          duplicateCount: { increment: 1 },
          lastReceivedAt: new Date(),
        },
      });
      return { inserted: false, duplicateCount: event.duplicateCount };
    }
  }

  markProcessing(provider: string, externalEventId: string) {
    return this.client.processedWebhookEvent.update({
      where: { provider_externalEventId: { provider, externalEventId } },
      data: {
        status: 'PROCESSING',
        processingStartedAt: new Date(),
        lastError: null,
      },
    });
  }

  claimNext(workerId: string) {
    return this.client
      .$queryRaw<
        Array<{
          id: string;
          organizationId: string;
          provider: string;
          externalEventId: string;
          eventType: string;
          normalizedEvent: Prisma.JsonValue | null;
          attempts: number;
          maxAttempts: number;
        }>
      >(
        Prisma.sql`
        UPDATE "ProcessedWebhookEvent"
        SET
          "status" = 'PROCESSING',
          "lockedAt" = NOW(),
          "lockedBy" = ${workerId},
          "attempts" = "attempts" + 1,
          "processingStartedAt" = NOW(),
          "processingCompletedAt" = NULL,
          "lastError" = NULL,
          "updatedAt" = NOW()
        WHERE "id" = (
          SELECT candidate."id"
          FROM "ProcessedWebhookEvent" candidate
          WHERE (
              candidate."status" = 'RECEIVED'
              OR (
                candidate."status" = 'PROCESSING'
                AND candidate."lockedAt" < NOW() - INTERVAL '5 minutes'
              )
            )
            AND candidate."availableAt" <= NOW()
            AND NOT EXISTS (
              SELECT 1
              FROM "ProcessedWebhookEvent" earlier
              WHERE candidate."streamKey" IS NOT NULL
                AND earlier."streamKey" = candidate."streamKey"
                AND earlier."status" IN ('RECEIVED', 'PROCESSING')
                AND (
                  earlier."processedAt" < candidate."processedAt"
                  OR (
                    earlier."processedAt" = candidate."processedAt"
                    AND earlier."id"::text < candidate."id"::text
                  )
                )
            )
          ORDER BY candidate."availableAt" ASC, candidate."processedAt" ASC
          FOR UPDATE OF candidate SKIP LOCKED
          LIMIT 1
        )
        RETURNING
          "id",
          "organizationId",
          "provider",
          "externalEventId",
          "eventType",
          "normalizedEvent",
          "attempts",
          "maxAttempts"
      `,
      )
      .then((rows) => rows[0] ?? null);
  }

  markProcessed(provider: string, externalEventId: string) {
    return this.client.processedWebhookEvent.update({
      where: { provider_externalEventId: { provider, externalEventId } },
      data: {
        status: 'PROCESSED',
        processingCompletedAt: new Date(),
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      },
    });
  }

  markProcessedById(id: string) {
    return this.client.processedWebhookEvent.update({
      where: { id },
      data: {
        status: 'PROCESSED',
        processingCompletedAt: new Date(),
        lockedAt: null,
        lockedBy: null,
        lastError: null,
      },
    });
  }

  markFailed(provider: string, externalEventId: string, error: string) {
    return this.client.processedWebhookEvent.update({
      where: { provider_externalEventId: { provider, externalEventId } },
      data: {
        status: 'FAILED',
        processingCompletedAt: new Date(),
        lastError: error.slice(0, 2_000),
      },
    });
  }

  markAttemptFailed(
    id: string,
    attempts: number,
    maxAttempts: number,
    error: string,
  ) {
    const terminal = attempts >= maxAttempts;
    const backoffMs = Math.min(60 * 60 * 1_000, 1_000 * 2 ** attempts);
    return this.client.processedWebhookEvent.update({
      where: { id },
      data: {
        status: terminal ? 'FAILED' : 'RECEIVED',
        availableAt: terminal ? undefined : new Date(Date.now() + backoffMs),
        processingCompletedAt: terminal ? new Date() : null,
        lockedAt: null,
        lockedBy: null,
        lastError: error.slice(0, 2_000),
      },
    });
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return isUniqueConstraintError(error);
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

export type Repositories = {
  organizations: OrganizationRepository;
  users: UserRepository;
  sessions: SessionRepository;
  auditLogs: AuditLogRepository;
  whatsappInstances: WhatsAppInstanceRepository;
  contacts: ContactRepository;
  services: ServiceRepository;
  servicePrices: ServicePriceRepository;
  serviceDocumentRequirements: ServiceDocumentRequirementRepository;
  proposals: ProposalRepository;
  sales: SaleRepository;
  payments: PaymentRepository;
  leadDocuments: LeadDocumentRepository;
  businessProcesses: BusinessProcessRepository;
  pipelines: PipelineRepository;
  templates: MessageTemplateRepository;
  leads: LeadRepository;
  leadAlerts: LeadAlertRepository;
  conversations: ConversationRepository;
  messages: MessageRepository;
  messageMedia: MessageMediaRepository;
  appointments: AppointmentRepository;
  followUps: FollowUpRepository;
  followUpSequences: FollowUpSequenceRepository;
  outbox: OutboxRepository;
  processedWebhooks: ProcessedWebhookRepository;
  dashboard: DashboardRepository;
  notifications: NotificationRepository;
  companyOnboardings: CompanyOnboardingRepository;
};

export function createRepositories(client: DatabaseClient): Repositories {
  return {
    organizations: new OrganizationRepository(client),
    users: new UserRepository(client),
    sessions: new SessionRepository(client),
    auditLogs: new AuditLogRepository(client),
    whatsappInstances: new WhatsAppInstanceRepository(client),
    contacts: new ContactRepository(client),
    services: new ServiceRepository(client),
    servicePrices: new ServicePriceRepository(client),
    serviceDocumentRequirements: new ServiceDocumentRequirementRepository(
      client,
    ),
    proposals: new ProposalRepository(client),
    sales: new SaleRepository(client),
    payments: new PaymentRepository(client),
    leadDocuments: new LeadDocumentRepository(client),
    businessProcesses: new BusinessProcessRepository(client),
    pipelines: new PipelineRepository(client),
    templates: new MessageTemplateRepository(client),
    leads: new LeadRepository(client),
    leadAlerts: new LeadAlertRepository(client),
    conversations: new ConversationRepository(client),
    messages: new MessageRepository(client),
    messageMedia: new MessageMediaRepository(client),
    appointments: new AppointmentRepository(client),
    followUps: new FollowUpRepository(client),
    followUpSequences: new FollowUpSequenceRepository(client),
    outbox: new OutboxRepository(client),
    processedWebhooks: new ProcessedWebhookRepository(client),
    dashboard: new DashboardRepository(client),
    notifications: new NotificationRepository(client),
    companyOnboardings: new CompanyOnboardingRepository(client),
  };
}

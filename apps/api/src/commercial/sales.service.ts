import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type SalePaymentStatus,
  type ServiceBillingCycle,
  withTransaction,
} from '@pacec/database';

import type { AuthenticatedUser } from '../auth/types.js';

type CreateProposalInput = {
  amountInCents?: number;
  setupFeeInCents?: number;
  discountInCents?: number;
  billingCycle?: ServiceBillingCycle;
  notes?: string;
  validUntil?: string;
};

@Injectable()
export class SalesService {
  async createProposal(
    user: AuthenticatedUser,
    leadId: string,
    input: CreateProposalInput,
  ) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const lead = await repositories.leads.findById(scope, leadId);
      if (!lead) throw new NotFoundException('Lead not found.');
      if (!lead.serviceId) {
        throw new BadRequestException('Lead must have a service.');
      }
      if (['WON', 'LOST'].includes(lead.status)) {
        throw new ConflictException('Closed leads cannot receive proposals.');
      }
      const price = await repositories.servicePrices.currentForService(
        scope,
        lead.serviceId,
      );
      const amountInCents = input.amountInCents ?? price?.amountInCents;
      const setupFeeInCents =
        input.setupFeeInCents ?? price?.setupFeeInCents ?? 0;
      const discountInCents = input.discountInCents ?? 0;
      const billingCycle =
        input.billingCycle ?? price?.billingCycle ?? 'ONE_TIME';
      this.validateAmounts(amountInCents, setupFeeInCents, discountInCents);
      const firstChargeAmountInCents =
        amountInCents! + setupFeeInCents - discountInCents;
      const validUntil = this.futureDate(input.validUntil);
      const notes = input.notes?.trim();
      if (notes && notes.length > 2_000) {
        throw new BadRequestException('Proposal notes are too long.');
      }
      const proposal = await repositories.proposals.create(scope, {
        leadId,
        serviceId: lead.serviceId,
        servicePriceId: price?.id,
        amountInCents: amountInCents!,
        setupFeeInCents,
        discountInCents,
        firstChargeAmountInCents,
        billingCycle,
        notes,
        validUntil,
      });
      await repositories.leads.recordHistory(scope, leadId, {
        userId: user.id,
        action: 'PROPOSAL_CREATED',
        after: {
          proposalId: proposal.id,
          firstChargeAmountInCents,
          billingCycle,
        },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Proposal',
        entityId: proposal.id,
        action: 'PROPOSAL_CREATED',
        after: {
          leadId,
          serviceId: lead.serviceId,
          amountInCents,
          setupFeeInCents,
          discountInCents,
          billingCycle,
        },
      });
      return proposal;
    });
  }

  async sendProposal(user: AuthenticatedUser, id: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const proposal = await repositories.proposals.findById(scope, id);
      if (!proposal) throw new NotFoundException('Proposal not found.');
      if (!['DRAFT', 'SENT'].includes(proposal.status)) {
        throw new ConflictException('Proposal can no longer be sent.');
      }
      if (proposal.validUntil && proposal.validUntil < new Date()) {
        throw new ConflictException('Proposal has expired.');
      }
      const conversation = proposal.lead.conversations[0];
      if (
        !conversation?.whatsappInstanceId ||
        !conversation.whatsappInstance?.isActive
      ) {
        throw new BadRequestException(
          'Lead has no active WhatsApp conversation.',
        );
      }
      const content = this.proposalMessage(proposal);
      const clientMessageId = randomUUID();
      const message = await repositories.messages.create(scope, {
        conversationId: conversation.id,
        whatsappInstanceId: conversation.whatsappInstanceId,
        clientMessageId,
        createdByUserId: user.id,
        direction: 'OUTBOUND',
        type: 'TEXT',
        status: 'QUEUED',
        content,
      });
      await repositories.outbox.enqueue(scope, {
        type: 'WHATSAPP_SEND',
        conversationId: conversation.id,
        messageId: message.id,
        payload: {
          organizationId: user.organizationId,
          messageId: message.id,
          clientMessageId,
          recipientPhone: proposal.lead.contact.phone,
          content: { kind: 'text', text: content },
          provider: conversation.whatsappInstance.provider,
          externalInstanceId: conversation.whatsappInstance.externalInstanceId,
        },
      });
      await repositories.proposals.updateStatus(scope, id, ['DRAFT', 'SENT'], {
        status: 'SENT',
        sentAt: new Date(),
      });
      await repositories.leads.recordHistory(scope, proposal.leadId, {
        userId: user.id,
        action: 'PROPOSAL_SENT',
        after: { proposalId: id, messageId: message.id },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Proposal',
        entityId: id,
        action: 'PROPOSAL_SENT',
      });
      return { sent: true, messageId: message.id };
    });
  }

  async acceptProposal(
    user: AuthenticatedUser,
    id: string,
    paymentStatus: SalePaymentStatus = 'PENDING',
  ) {
    if (!['PENDING', 'PAID'].includes(paymentStatus)) {
      throw new BadRequestException('Invalid initial payment status.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const proposal = await repositories.proposals.findById(scope, id);
      if (!proposal) throw new NotFoundException('Proposal not found.');
      if (proposal.sale && proposal.status === 'ACCEPTED') return proposal.sale;
      if (!['DRAFT', 'SENT'].includes(proposal.status)) {
        throw new ConflictException('Proposal cannot be accepted.');
      }
      if (proposal.validUntil && proposal.validUntil < new Date()) {
        throw new ConflictException('Proposal has expired.');
      }
      const now = new Date();
      const updated = await repositories.proposals.updateStatus(
        scope,
        id,
        ['DRAFT', 'SENT'],
        { status: 'ACCEPTED', acceptedAt: now },
      );
      if (updated.count !== 1) {
        throw new ConflictException('Proposal was changed concurrently.');
      }
      const sale = await repositories.sales.create(scope, {
        proposalId: id,
        leadId: proposal.leadId,
        serviceId: proposal.serviceId,
        paymentStatus,
        firstChargeAmountInCents: proposal.firstChargeAmountInCents,
        recurringAmountInCents:
          proposal.billingCycle === 'MONTHLY' ? proposal.amountInCents : 0,
        setupFeeInCents: proposal.setupFeeInCents,
        billingCycle: proposal.billingCycle,
        paidAt: paymentStatus === 'PAID' ? now : undefined,
      });
      await repositories.leads.update(scope, proposal.leadId, {
        status: 'WON',
        wonAt: now,
        automationActive: false,
        nextActionAt: null,
      });
      await repositories.followUps.cancelPendingForLead(
        scope,
        proposal.leadId,
        'PROPOSAL_ACCEPTED',
      );
      await repositories.leads.recordHistory(scope, proposal.leadId, {
        userId: user.id,
        action: 'PROPOSAL_ACCEPTED',
        after: {
          proposalId: id,
          saleId: sale.id,
          paymentStatus,
          firstChargeAmountInCents: sale.firstChargeAmountInCents,
        },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Sale',
        entityId: sale.id,
        action: 'SALE_CONFIRMED',
        after: {
          proposalId: id,
          leadId: proposal.leadId,
          paymentStatus,
        },
      });
      await repositories.outbox.enqueue(scope, {
        type: 'DOMAIN_EVENT',
        payload: {
          eventName: 'SaleConfirmed',
          aggregateType: 'Sale',
          aggregateId: sale.id,
          organizationId: user.organizationId,
          leadId: proposal.leadId,
          occurredAt: now.toISOString(),
        },
      });
      return sale;
    });
  }

  async updatePayment(
    user: AuthenticatedUser,
    id: string,
    paymentStatus?: SalePaymentStatus,
  ) {
    if (
      !paymentStatus ||
      !['PENDING', 'PAID', 'FAILED', 'REFUNDED'].includes(paymentStatus)
    ) {
      throw new BadRequestException('Invalid payment status.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const sale = await repositories.sales.findById(scope, id);
      if (!sale) throw new NotFoundException('Sale not found.');
      await repositories.sales.updatePayment(scope, id, paymentStatus);
      await repositories.leads.recordHistory(scope, sale.leadId, {
        userId: user.id,
        action: 'SALE_PAYMENT_STATUS_CHANGED',
        before: { paymentStatus: sale.paymentStatus },
        after: { paymentStatus },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Sale',
        entityId: id,
        action: 'SALE_PAYMENT_STATUS_CHANGED',
        before: { paymentStatus: sale.paymentStatus },
        after: { paymentStatus },
      });
      return { updated: true };
    });
  }

  async attachDocument(
    user: AuthenticatedUser,
    leadId: string,
    input: {
      messageMediaId?: string;
      requirementId?: string;
      documentType?: string;
    },
  ) {
    const customDocumentType = input.documentType?.trim();
    if (
      !input.messageMediaId ||
      (!input.requirementId && !customDocumentType) ||
      (customDocumentType && customDocumentType.length > 100)
    ) {
      throw new BadRequestException(
        'Media and a checklist item or document type are required.',
      );
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const [lead, media, existingDocument] = await Promise.all([
        repositories.leads.findById(scope, leadId),
        repositories.messageMedia.findForLead(
          scope,
          input.messageMediaId!,
          leadId,
        ),
        repositories.leadDocuments.findByMedia(scope, input.messageMediaId!),
      ]);
      if (!lead || !media) {
        throw new NotFoundException('Lead media not found.');
      }
      if (existingDocument) {
        throw new ConflictException('Media is already classified.');
      }
      const requirement = input.requirementId
        ? await repositories.serviceDocumentRequirements.findById(
            scope,
            input.requirementId,
          )
        : null;
      if (
        requirement &&
        (!lead.serviceId ||
          requirement.serviceId !== lead.serviceId ||
          !requirement.isActive)
      ) {
        throw new BadRequestException(
          'Document requirement does not belong to the lead service.',
        );
      }
      if (input.requirementId && !requirement) {
        throw new NotFoundException('Document requirement not found.');
      }
      const acceptedMimeTypes = Array.isArray(requirement?.acceptedMimeTypes)
        ? requirement.acceptedMimeTypes.filter(
            (value): value is string => typeof value === 'string',
          )
        : [];
      if (
        acceptedMimeTypes.length > 0 &&
        !acceptedMimeTypes.includes(media.mimeType)
      ) {
        throw new BadRequestException(
          'Media format is not accepted for this checklist item.',
        );
      }
      const documentType = requirement?.name ?? customDocumentType!;
      const document = await repositories.leadDocuments.create(scope, {
        leadId,
        messageMediaId: media.id,
        requirementId: requirement?.id,
        documentType,
      });
      await repositories.leads.recordHistory(scope, leadId, {
        userId: user.id,
        action: 'LEAD_DOCUMENT_ATTACHED',
        after: {
          documentId: document.id,
          requirementId: requirement?.id,
          documentType,
        },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'LeadDocument',
        entityId: document.id,
        action: 'LEAD_DOCUMENT_ATTACHED',
        after: {
          leadId,
          messageMediaId: media.id,
          requirementId: requirement?.id,
          documentType,
        },
      });
      return document;
    });
  }

  async reviewDocument(
    user: AuthenticatedUser,
    id: string,
    input: { status?: 'VALIDATED' | 'REJECTED'; reviewNotes?: string },
  ) {
    if (!input.status || !['VALIDATED', 'REJECTED'].includes(input.status)) {
      throw new BadRequestException('Invalid document review status.');
    }
    const reviewNotes = input.reviewNotes?.trim();
    if (input.status === 'REJECTED' && !reviewNotes) {
      throw new BadRequestException('Review notes are required when rejected.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const document = await repositories.leadDocuments.findById(scope, id);
      if (!document) throw new NotFoundException('Document not found.');
      await repositories.leadDocuments.review(
        scope,
        id,
        input.status!,
        reviewNotes,
      );
      await repositories.leads.recordHistory(scope, document.leadId, {
        userId: user.id,
        action: 'LEAD_DOCUMENT_REVIEWED',
        before: { status: document.status },
        after: { status: input.status, reviewNotes },
      });
      return { updated: true };
    });
  }

  private validateAmounts(
    amountInCents: number | undefined,
    setupFeeInCents: number,
    discountInCents: number,
  ) {
    if (
      amountInCents === undefined ||
      ![amountInCents, setupFeeInCents, discountInCents].every(
        (value) =>
          Number.isInteger(value) && value >= 0 && value <= 1_000_000_000,
      ) ||
      discountInCents > amountInCents + setupFeeInCents
    ) {
      throw new BadRequestException('Invalid proposal amounts.');
    }
  }

  private futureDate(value?: string) {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime()) || date <= new Date()) {
      throw new BadRequestException('Proposal validity must be in the future.');
    }
    return date;
  }

  private proposalMessage(proposal: {
    service: { name: string };
    amountInCents: number;
    setupFeeInCents: number;
    discountInCents: number;
    firstChargeAmountInCents: number;
    billingCycle: ServiceBillingCycle;
    notes: string | null;
    validUntil: Date | null;
  }) {
    const money = (value: number) =>
      new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: 'BRL',
      }).format(value / 100);
    const lines = [
      `Proposta para ${proposal.service.name}`,
      proposal.billingCycle === 'MONTHLY'
        ? `Mensalidade: ${money(proposal.amountInCents)}`
        : `Valor do serviço: ${money(proposal.amountInCents)}`,
    ];
    if (proposal.setupFeeInCents > 0) {
      lines.push(`Taxa inicial: ${money(proposal.setupFeeInCents)}`);
    }
    if (proposal.discountInCents > 0) {
      lines.push(`Desconto: ${money(proposal.discountInCents)}`);
    }
    lines.push(
      `Primeira cobrança: ${money(proposal.firstChargeAmountInCents)}`,
    );
    if (proposal.validUntil) {
      lines.push(
        `Válida até: ${proposal.validUntil.toLocaleDateString('pt-BR')}`,
      );
    }
    if (proposal.notes) lines.push('', proposal.notes);
    lines.push('', 'Se estiver de acordo, responda a esta mensagem.');
    return lines.join('\n');
  }
}

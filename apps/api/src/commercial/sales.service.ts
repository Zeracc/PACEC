import { createHash, randomBytes, randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  createRepositories,
  getPrismaClient,
  type ProposalStatus,
  type Repositories,
  type SalePaymentStatus,
  type ServiceBillingCycle,
  withTransaction,
} from '@pacec/database';

import type { AuthenticatedUser } from '../auth/types.js';
import {
  configuredFollowUpDelay,
  followUpRules,
  scheduleAfter,
} from '../followups/rules.js';
import { PaymentsService } from '../payments/payments.service.js';

type CreateProposalInput = {
  amountInCents?: number;
  setupFeeInCents?: number;
  discountInCents?: number;
  billingCycle?: ServiceBillingCycle;
  scope?: string;
  estimatedCompletionDays?: number;
  notes?: string;
  validUntil?: string;
  templateKey?: string;
};

const proposalTransitions: Record<ProposalStatus, ProposalStatus[]> = {
  DRAFT: ['SENT', 'AWAITING_PAYMENT', 'CANCELED'],
  SENT: ['SENT', 'AWAITING_PAYMENT', 'REJECTED', 'EXPIRED', 'CANCELED'],
  ACCEPTED: ['AWAITING_PAYMENT', 'CANCELED'],
  AWAITING_PAYMENT: ['PAID', 'CANCELED'],
  PAID: [],
  REJECTED: [],
  EXPIRED: [],
  CANCELED: [],
};

const proposalTemplates = [
  {
    key: 'abertura_empresa',
    service: 'Abertura de empresa',
    title: 'Abertura de empresa',
    scope:
      'Constituição da empresa, orientação de enquadramento inicial, preparação do processo e acompanhamento até a etapa operacional definida.',
    estimatedCompletionDays: 30,
    notes:
      'Valores e prazos podem variar conforme cidade, atividade, tipo societário e exigências dos órgãos envolvidos.',
  },
  {
    key: 'alteracao_contratual',
    service: 'Alteração contratual',
    title: 'Alteração contratual',
    scope:
      'Levantamento das alterações necessárias, preparação da documentação societária e acompanhamento do protocolo até conclusão.',
    estimatedCompletionDays: 20,
    notes:
      'A proposta considera a alteração comercial combinada e pode ser ajustada se surgirem exigências adicionais.',
  },
  {
    key: 'troca_contador',
    service: 'Troca de contador',
    title: 'Troca de contador',
    scope:
      'Planejamento da transição contábil, checklist de documentos, orientação para acesso aos sistemas e início assistido da operação.',
    estimatedCompletionDays: 15,
    notes:
      'A troca depende da disponibilidade dos documentos e acessos fornecidos pelo cliente e pelo contador anterior.',
  },
] as const;

export function isValidProposalTransition(
  from: ProposalStatus,
  to: ProposalStatus,
) {
  return from === to || proposalTransitions[from].includes(to);
}

@Injectable()
export class SalesService {
  constructor(
    private readonly payments: PaymentsService = new PaymentsService(),
  ) {}

  listProposalTemplates() {
    return proposalTemplates;
  }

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
      const template = proposalTemplates.find(
        (candidate) => candidate.key === input.templateKey,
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
      const proposalScope =
        input.scope?.trim() || template?.scope || lead.service?.description;
      if (proposalScope && proposalScope.length > 4_000) {
        throw new BadRequestException('Proposal scope is too long.');
      }
      if (
        input.estimatedCompletionDays !== undefined &&
        (!Number.isInteger(input.estimatedCompletionDays) ||
          input.estimatedCompletionDays < 1 ||
          input.estimatedCompletionDays > 365)
      ) {
        throw new BadRequestException('Invalid estimated completion time.');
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
        scope: proposalScope ?? undefined,
        estimatedCompletionDays:
          input.estimatedCompletionDays ?? template?.estimatedCompletionDays,
        notes: notes ?? template?.notes,
        validUntil,
      });
      await repositories.leads.recordHistory(scope, leadId, {
        userId: user.id,
        action: 'PROPOSAL_CREATED',
        after: {
          proposalId: proposal.id,
          firstChargeAmountInCents,
          billingCycle,
          templateKey: template?.key,
        },
      });
      await repositories.proposals.recordEvent(scope, proposal.id, {
        userId: user.id,
        action: 'CREATED',
        data: {
          amountInCents: proposal.firstChargeAmountInCents,
          billingCycle,
          templateKey: template?.key,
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
      if (!isValidProposalTransition(proposal.status, 'AWAITING_PAYMENT')) {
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
      const publicToken = randomBytes(32).toString('base64url');
      const publicTokenHash = createHash('sha256')
        .update(publicToken)
        .digest('hex');
      const publicTokenExpiresAt =
        proposal.validUntil ?? new Date(Date.now() + 30 * 24 * 60 * 60_000);
      const publicAppUrl =
        process.env.PUBLIC_APP_URL ??
        process.env.NEXT_PUBLIC_SITE_URL ??
        'http://localhost:3000';
      const proposalUrl = `${publicAppUrl}/propostas/${publicToken}`;
      const contentWithLink = `${content}\n\nVisualize e aceite com segurança: ${proposalUrl}`;
      const clientMessageId = randomUUID();
      const message = await repositories.messages.create(scope, {
        conversationId: conversation.id,
        whatsappInstanceId: conversation.whatsappInstanceId,
        clientMessageId,
        createdByUserId: user.id,
        direction: 'OUTBOUND',
        type: 'TEXT',
        status: 'QUEUED',
        content: contentWithLink,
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
          content: { kind: 'text', text: contentWithLink },
          provider: conversation.whatsappInstance.provider,
          externalInstanceId: conversation.whatsappInstance.externalInstanceId,
        },
      });
      await repositories.proposals.updateStatus(scope, id, ['DRAFT', 'SENT'], {
        status: 'SENT',
        sentAt: new Date(),
      });
      await repositories.proposals.setPublicToken(
        scope,
        id,
        publicTokenHash,
        publicTokenExpiresAt,
      );
      await repositories.proposals.recordEvent(scope, id, {
        userId: user.id,
        action: 'SENT',
        data: {
          messageId: message.id,
          publicTokenExpiresAt: publicTokenExpiresAt.toISOString(),
        },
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
      await this.movePipelineStage(
        repositories,
        user.organizationId,
        proposal.leadId,
        'Proposta enviada',
      );
      const organization = await repositories.organizations.findById(
        user.organizationId,
      );
      if (organization?.postClosingFollowUpsEnabled) {
        await repositories.followUps.schedule(scope, {
          leadId: proposal.leadId,
          conversationId: conversation.id,
          purpose: followUpRules.proposalPending.purpose,
          deduplicationKey: `proposal:${id}:pending`,
          scheduledAt: scheduleAfter(
            configuredFollowUpDelay(
              organization.postClosingFollowUpSettings,
              followUpRules.proposalPending.purpose,
              followUpRules.proposalPending.delayMinutes,
            ),
          ),
          content: followUpRules.proposalPending.content,
        });
      }
      return { sent: true, messageId: message.id };
    });
  }

  async acceptProposal(user: AuthenticatedUser, id: string) {
    return this.acceptWithContext(
      user.organizationId,
      user.id,
      id,
      'INTERNAL_PANEL',
    );
  }

  async getPublicProposal(token: string) {
    const proposal = await this.findPublicProposal(token);
    await createRepositories(getPrismaClient()).proposals.recordEvent(
      { organizationId: proposal.organizationId },
      proposal.id,
      { action: 'VIEWED', data: { source: 'SECURE_LINK' } },
    );
    return {
      id: proposal.id,
      service: proposal.service.name,
      customerName: proposal.lead.contact.name,
      status: proposal.status,
      currency: proposal.currency,
      amountInCents: proposal.amountInCents,
      setupFeeInCents: proposal.setupFeeInCents,
      discountInCents: proposal.discountInCents,
      firstChargeAmountInCents: proposal.firstChargeAmountInCents,
      billingCycle: proposal.billingCycle,
      scope: proposal.scope,
      estimatedCompletionDays: proposal.estimatedCompletionDays,
      notes: proposal.notes,
      validUntil: proposal.validUntil,
      acceptedAt: proposal.acceptedAt,
      payments: proposal.payments.map((payment) => ({
        id: payment.id,
        status: payment.status,
        amountInCents: payment.amountInCents,
        dueAt: payment.dueAt,
        checkoutUrl: payment.checkoutUrl,
      })),
    };
  }

  async acceptPublicProposal(token: string) {
    const proposal = await this.findPublicProposal(token);
    return this.acceptWithContext(
      proposal.organizationId,
      undefined,
      proposal.id,
      'SECURE_LINK',
    );
  }

  async rejectPublicProposal(token: string, reason?: string) {
    const proposal = await this.findPublicProposal(token);
    const rejectionReason = reason?.trim();
    if (rejectionReason && rejectionReason.length > 1_000) {
      throw new BadRequestException('Rejection reason is too long.');
    }
    const scope = { organizationId: proposal.organizationId };
    return withTransaction(async (repositories) => {
      const current = await repositories.proposals.findById(scope, proposal.id);
      if (!current) throw new NotFoundException('Proposal not found.');
      if (current.status === 'REJECTED') {
        return { rejected: true, duplicate: true };
      }
      if (!['SENT'].includes(current.status)) {
        throw new ConflictException('Proposal cannot be rejected.');
      }
      await repositories.proposals.updateStatus(scope, proposal.id, ['SENT'], {
        status: 'REJECTED',
        rejectedAt: new Date(),
      });
      await repositories.proposals.recordEvent(scope, proposal.id, {
        action: 'REJECTED',
        data: { source: 'SECURE_LINK', reason: rejectionReason },
      });
      await repositories.leads.recordHistory(scope, proposal.leadId, {
        action: 'PROPOSAL_REJECTED',
        after: { proposalId: proposal.id, reason: rejectionReason },
      });
      await repositories.auditLogs.record(scope, {
        entityType: 'Proposal',
        entityId: proposal.id,
        action: 'PROPOSAL_REJECTED',
        after: { source: 'SECURE_LINK', reason: rejectionReason },
      });
      return { rejected: true, duplicate: false };
    });
  }

  private async acceptWithContext(
    organizationId: string,
    userId: string | undefined,
    id: string,
    source: 'INTERNAL_PANEL' | 'SECURE_LINK',
  ) {
    const sale = await withTransaction(async (repositories) => {
      const scope = { organizationId };
      const proposal = await repositories.proposals.findById(scope, id);
      if (!proposal) throw new NotFoundException('Proposal not found.');
      if (
        proposal.sale &&
        ['ACCEPTED', 'AWAITING_PAYMENT', 'PAID'].includes(proposal.status)
      ) {
        return proposal.sale;
      }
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
        { status: 'AWAITING_PAYMENT', acceptedAt: now },
      );
      if (updated.count !== 1) {
        throw new ConflictException('Proposal was changed concurrently.');
      }
      const sale = await repositories.sales.create(scope, {
        proposalId: id,
        leadId: proposal.leadId,
        serviceId: proposal.serviceId,
        paymentStatus: 'PENDING',
        firstChargeAmountInCents: proposal.firstChargeAmountInCents,
        recurringAmountInCents:
          proposal.billingCycle === 'MONTHLY' ? proposal.amountInCents : 0,
        setupFeeInCents: proposal.setupFeeInCents,
        billingCycle: proposal.billingCycle,
      });
      await repositories.leads.update(scope, proposal.leadId, {
        status: 'WON',
        wonAt: now,
        automationActive: false,
        nextActionAt: null,
      });
      await this.movePipelineStage(
        repositories,
        organizationId,
        proposal.leadId,
        'Aguardando pagamento',
      );
      await repositories.followUps.cancelPendingForLead(
        scope,
        proposal.leadId,
        'PROPOSAL_ACCEPTED',
      );
      await repositories.leads.recordHistory(scope, proposal.leadId, {
        userId,
        action: 'PROPOSAL_ACCEPTED',
        after: {
          proposalId: id,
          saleId: sale.id,
          paymentStatus: 'PENDING',
          firstChargeAmountInCents: sale.firstChargeAmountInCents,
        },
      });
      await repositories.auditLogs.record(scope, {
        userId,
        entityType: 'Sale',
        entityId: sale.id,
        action: 'SALE_CONFIRMED',
        after: {
          proposalId: id,
          leadId: proposal.leadId,
          paymentStatus: 'PENDING',
        },
      });
      await repositories.proposals.recordEvent(scope, id, {
        userId,
        action: 'ACCEPTED',
        data: { saleId: sale.id, source },
      });
      await this.enqueueAcceptanceConfirmation(
        repositories,
        organizationId,
        proposal,
      );
      await repositories.outbox.enqueue(scope, {
        type: 'DOMAIN_EVENT',
        payload: {
          eventName: 'SaleConfirmed',
          aggregateType: 'Sale',
          aggregateId: sale.id,
          organizationId,
          leadId: proposal.leadId,
          occurredAt: now.toISOString(),
        },
      });
      const conversation = proposal.lead.conversations[0];
      const organization =
        await repositories.organizations.findById(organizationId);
      if (conversation && organization?.postClosingFollowUpsEnabled) {
        await repositories.followUps.schedule(scope, {
          leadId: proposal.leadId,
          conversationId: conversation.id,
          purpose: followUpRules.paymentPending.purpose,
          deduplicationKey: `sale:${sale.id}:payment`,
          scheduledAt: scheduleAfter(
            configuredFollowUpDelay(
              organization.postClosingFollowUpSettings,
              followUpRules.paymentPending.purpose,
              followUpRules.paymentPending.delayMinutes,
            ),
          ),
          content: followUpRules.paymentPending.content,
        });
      }
      return sale;
    });
    const payment = await this.payments.createForSale(organizationId, sale.id);
    return { ...sale, payment };
  }

  private async findPublicProposal(token: string) {
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) {
      throw new NotFoundException('Proposal not found.');
    }
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const proposal =
      await createRepositories(
        getPrismaClient(),
      ).proposals.findByPublicTokenHash(tokenHash);
    if (
      !proposal ||
      !proposal.publicTokenExpiresAt ||
      proposal.publicTokenExpiresAt < new Date() ||
      proposal.status === 'DRAFT'
    ) {
      throw new NotFoundException('Proposal not found or link expired.');
    }
    return proposal;
  }

  async updatePayment(
    user: AuthenticatedUser,
    id: string,
    paymentStatus?: SalePaymentStatus,
  ) {
    if (paymentStatus !== 'PAID') {
      throw new BadRequestException(
        'Only an explicit paid registration is supported by this endpoint.',
      );
    }
    const scope = { organizationId: user.organizationId };
    const payment = await createRepositories(
      getPrismaClient(),
    ).payments.findBySale(scope, id);
    if (!payment) throw new NotFoundException('Payment charge not found.');
    return this.payments.confirmMock(user, payment.id);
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
      await repositories.leadDocuments.review(scope, id, input.status!, {
        notes: reviewNotes,
        reviewedByUserId: user.id,
      });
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

  private async movePipelineStage(
    repositories: Repositories,
    organizationId: string,
    leadId: string,
    stageName: string,
  ) {
    const scope = { organizationId };
    const target = await repositories.pipelines.findStageByName(
      scope,
      stageName,
    );
    if (!target) return;
    const lead = await repositories.leads.findById(scope, leadId);
    if (!lead || lead.pipelineStageId === target.id) return;
    await repositories.leads.update(scope, leadId, {
      pipelineStageId: target.id,
    });
    await repositories.leads.recordHistory(scope, leadId, {
      action: 'PIPELINE_STAGE_CHANGED_AUTOMATICALLY',
      before: { pipelineStageId: lead.pipelineStageId },
      after: { pipelineStageId: target.id, stageName },
    });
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

  private async enqueueAcceptanceConfirmation(
    repositories: Repositories,
    organizationId: string,
    proposal: NonNullable<
      Awaited<ReturnType<Repositories['proposals']['findById']>>
    >,
  ) {
    const conversation = proposal.lead.conversations[0];
    if (!conversation?.whatsappInstance) return;
    const content =
      'Proposta aceita com sucesso. Enviamos a cobrança e sua contratação ficará aguardando a confirmação do pagamento.';
    const clientMessageId = randomUUID();
    const scope = { organizationId };
    const message = await repositories.messages.create(scope, {
      conversationId: conversation.id,
      whatsappInstanceId: conversation.whatsappInstance.id,
      clientMessageId,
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
        organizationId,
        messageId: message.id,
        clientMessageId,
        recipientPhone: proposal.lead.contact.phone,
        content: { kind: 'text', text: content },
        provider: conversation.whatsappInstance.provider,
        externalInstanceId: conversation.whatsappInstance.externalInstanceId,
      },
    });
  }
}

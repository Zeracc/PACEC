import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  PaymentProvider,
  PaymentStatus as ProviderPaymentStatus,
  PaymentWebhookResult,
} from '@pacec/contracts';
import {
  createRepositories,
  getPrismaClient,
  type PaymentStatus,
  type Prisma,
  type Repositories,
  withTransaction,
} from '@pacec/database';

import type { AuthenticatedUser } from '../auth/types.js';
import { followUpRules, scheduleAfter } from '../followups/rules.js';
import { MockPaymentProvider } from './mock-payment.provider.js';
import { PAYMENT_PROVIDER } from './payment.tokens.js';

const providerToDomainStatus: Record<ProviderPaymentStatus, PaymentStatus> = {
  PENDING: 'PENDING',
  PAID: 'PAID',
  FAILED: 'FAILED',
  EXPIRED: 'EXPIRED',
  CANCELED: 'CANCELED',
  REFUNDED: 'REFUNDED',
};

const allowedTransitions: Record<PaymentStatus, PaymentStatus[]> = {
  PENDING: ['PAID', 'FAILED', 'EXPIRED', 'CANCELED'],
  FAILED: ['PENDING', 'PAID', 'CANCELED'],
  EXPIRED: ['PAID', 'CANCELED'],
  PAID: ['REFUNDED'],
  CANCELED: [],
  REFUNDED: [],
};

export function isValidPaymentTransition(
  from: PaymentStatus,
  to: PaymentStatus,
) {
  return from === to || allowedTransitions[from].includes(to);
}

@Injectable()
export class PaymentsService {
  private readonly provider: PaymentProvider;

  constructor(
    @Optional() @Inject(PAYMENT_PROVIDER) provider?: PaymentProvider,
  ) {
    this.provider = provider ?? new MockPaymentProvider();
  }

  async createForSale(organizationId: string, saleId: string) {
    const repositories = createRepositories(getPrismaClient());
    const scope = { organizationId };
    const idempotencyKey = `proposal-first-charge:${saleId}`;
    const existing = await repositories.payments.findByIdempotencyKey(
      scope,
      idempotencyKey,
    );
    if (existing) return existing;
    const sale = await repositories.sales.findById(scope, saleId);
    if (!sale) throw new NotFoundException('Sale not found.');
    const proposal = await repositories.proposals.findById(
      scope,
      sale.proposalId,
    );
    if (!proposal) throw new NotFoundException('Proposal not found.');
    const dueAt = scheduleAfter(
      Number(process.env.PAYMENT_DUE_DAYS ?? 7) * 24 * 60,
    );
    const publicAppUrl =
      process.env.PUBLIC_APP_URL ??
      process.env.NEXT_PUBLIC_SITE_URL ??
      'http://localhost:3000';
    const checkout = await this.provider.createCheckout({
      organizationId,
      proposalId: proposal.id,
      leadId: proposal.leadId,
      serviceId: proposal.serviceId,
      amountInCents: proposal.firstChargeAmountInCents,
      currency: 'BRL',
      customer: {
        name: proposal.lead.contact.name ?? undefined,
        email: proposal.lead.contact.email ?? undefined,
        phone: proposal.lead.contact.phone,
      },
      successUrl: `${publicAppUrl}/propostas/${proposal.id}?payment=success`,
      cancelUrl: `${publicAppUrl}/propostas/${proposal.id}?payment=canceled`,
      idempotencyKey,
      dueAt,
    });
    return withTransaction(async (transactionRepositories) => {
      const concurrent =
        await transactionRepositories.payments.findByIdempotencyKey(
          scope,
          idempotencyKey,
        );
      if (concurrent) return concurrent;
      const payment = await transactionRepositories.payments.create(scope, {
        proposalId: proposal.id,
        saleId: sale.id,
        provider: this.provider.name,
        amountInCents: proposal.firstChargeAmountInCents,
        dueAt: checkout.expiresAt ?? dueAt,
        externalReference: checkout.externalPaymentId,
        checkoutUrl: checkout.checkoutUrl,
        idempotencyKey,
      });
      await transactionRepositories.proposals.recordEvent(scope, proposal.id, {
        action: 'PAYMENT_CHARGE_CREATED',
        data: {
          paymentId: payment.id,
          provider: payment.provider,
          amountInCents: payment.amountInCents,
          dueAt: payment.dueAt.toISOString(),
        },
      });
      return payment;
    });
  }

  async confirmMock(user: AuthenticatedUser, paymentId: string) {
    const payment = await createRepositories(
      getPrismaClient(),
    ).payments.findById({ organizationId: user.organizationId }, paymentId);
    if (!payment) throw new NotFoundException('Payment not found.');
    if (payment.provider !== 'mock') {
      throw new BadRequestException(
        'Only mock payments can be confirmed here.',
      );
    }
    return this.applyWebhook({
      externalEventId: `manual:${payment.id}:${randomUUID()}`,
      externalPaymentId: payment.externalReference,
      status: 'PAID',
      confirmedAt: new Date(),
      raw: { source: 'INTERNAL_MOCK_CONFIRMATION', userId: user.id },
    });
  }

  handleWebhook(provider: string, payload: unknown, signature?: string) {
    if (provider !== this.provider.name || !this.provider.parseWebhook) {
      throw new NotFoundException('Payment provider is unavailable.');
    }
    try {
      return this.applyWebhook(this.provider.parseWebhook(payload, signature));
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === 'INVALID_PAYMENT_WEBHOOK_SIGNATURE'
      ) {
        throw new UnauthorizedException('Invalid webhook signature.');
      }
      throw error;
    }
  }

  private async applyWebhook(event: PaymentWebhookResult) {
    const existing = await createRepositories(
      getPrismaClient(),
    ).payments.findByExternalReference(
      this.provider.name,
      event.externalPaymentId,
    );
    if (!existing) throw new NotFoundException('Payment not found.');
    const scope = { organizationId: existing.organizationId };
    return withTransaction(async (repositories) => {
      await repositories.payments.acquireLock(
        this.provider.name,
        event.externalPaymentId,
      );
      const payment = await repositories.payments.findByExternalReference(
        this.provider.name,
        event.externalPaymentId,
      );
      if (!payment || payment.organizationId !== scope.organizationId) {
        throw new NotFoundException('Payment not found.');
      }
      const recorded = await repositories.payments.recordWebhookIfNew(scope, {
        paymentId: payment.id,
        provider: this.provider.name,
        externalEventId: event.externalEventId,
        payload: (event.raw ?? {
          status: event.status,
        }) as Prisma.InputJsonValue,
      });
      if (!recorded.inserted) return { duplicate: true, payment };
      const nextStatus = providerToDomainStatus[event.status];
      if (payment.status !== nextStatus) {
        if (!isValidPaymentTransition(payment.status, nextStatus)) {
          throw new ConflictException(
            `Invalid payment transition: ${payment.status} -> ${nextStatus}.`,
          );
        }
        await repositories.payments.updateStatus(
          scope,
          payment.id,
          nextStatus,
          event.confirmedAt,
        );
        await repositories.proposals.recordEvent(scope, payment.proposalId, {
          action: 'PAYMENT_STATUS_CHANGED',
          data: {
            paymentId: payment.id,
            before: payment.status,
            after: nextStatus,
            externalEventId: event.externalEventId,
          },
        });
      }
      if (nextStatus === 'PAID' && payment.status !== 'PAID') {
        if (!payment.sale) {
          throw new ConflictException('Payment is not associated with a sale.');
        }
        await repositories.sales.updatePayment(scope, payment.sale.id, 'PAID');
        await repositories.proposals.updateStatus(
          scope,
          payment.proposalId,
          ['ACCEPTED', 'AWAITING_PAYMENT'],
          { status: 'PAID' },
        );
        await repositories.followUps.cancelPendingForLead(
          scope,
          payment.proposal.leadId,
          'PAYMENT_CONFIRMED',
          followUpRules.paymentPending.purpose,
        );
        await this.movePipelineStage(
          repositories,
          payment.organizationId,
          payment.proposal.leadId,
          'Documentos pendentes',
        );
        await repositories.leads.recordHistory(scope, payment.proposal.leadId, {
          action: 'PAYMENT_CONFIRMED',
          after: {
            proposalId: payment.proposalId,
            paymentId: payment.id,
            processCreation: 'AVAILABLE_MANUALLY',
          },
        });
        await this.enqueueConfirmation(repositories, payment);
        await repositories.auditLogs.record(scope, {
          entityType: 'Payment',
          entityId: payment.id,
          action: 'PAYMENT_CONFIRMED_BY_WEBHOOK',
          before: { status: payment.status },
          after: {
            status: 'PAID',
            provider: this.provider.name,
            externalEventId: event.externalEventId,
          },
        });
      }
      await repositories.payments.markWebhookProcessed(recorded.event.id);
      return { duplicate: false, paymentId: payment.id, status: nextStatus };
    });
  }

  private async enqueueConfirmation(
    repositories: Parameters<Parameters<typeof withTransaction>[0]>[0],
    payment: NonNullable<
      Awaited<
        ReturnType<
          ReturnType<
            typeof createRepositories
          >['payments']['findByExternalReference']
        >
      >
    >,
  ) {
    const conversation = payment.proposal.lead.conversations[0];
    if (!conversation?.whatsappInstance) return;
    const content =
      'Pagamento confirmado. Sua contratação foi liberada e nossa equipe dará o próximo passo para iniciar o processo.';
    const clientMessageId = randomUUID();
    const message = await repositories.messages.create(
      { organizationId: payment.organizationId },
      {
        conversationId: conversation.id,
        whatsappInstanceId: conversation.whatsappInstance.id,
        clientMessageId,
        direction: 'OUTBOUND',
        type: 'TEXT',
        status: 'QUEUED',
        content,
      },
    );
    await repositories.outbox.enqueue(
      { organizationId: payment.organizationId },
      {
        type: 'WHATSAPP_SEND',
        conversationId: conversation.id,
        messageId: message.id,
        payload: {
          organizationId: payment.organizationId,
          messageId: message.id,
          clientMessageId,
          recipientPhone: payment.proposal.lead.contact.phone,
          content: { kind: 'text', text: content },
          provider: conversation.whatsappInstance.provider,
          externalInstanceId: conversation.whatsappInstance.externalInstanceId,
        },
      },
    );
  }

  private async movePipelineStage(
    repositories: Repositories,
    organizationId: string,
    leadId: string,
    stageName: string,
  ) {
    const scope = { organizationId };
    const [lead, target] = await Promise.all([
      repositories.leads.findById(scope, leadId),
      repositories.pipelines.findStageByName(scope, stageName),
    ]);
    if (!lead || !target || lead.pipelineStageId === target.id) return;
    await repositories.leads.update(scope, leadId, {
      pipelineStageId: target.id,
    });
    await repositories.leads.recordHistory(scope, leadId, {
      action: 'PIPELINE_STAGE_CHANGED_AUTOMATICALLY',
      before: { pipelineStageId: lead.pipelineStageId },
      after: { pipelineStageId: target.id, stageName },
    });
  }
}

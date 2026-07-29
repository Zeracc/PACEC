import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import {
  type Prisma,
  type Repositories,
  withTransaction,
} from '@pacec/database';

import { MessageTemplateFactory } from './template.factory.js';

type InboundQualificationInput = {
  organizationId: string;
  contactId: string;
  conversationId: string;
  whatsappInstanceId: string;
  text?: string;
};

type StepResult = {
  answerKey: string;
  value: string | number | boolean;
  nextState: string;
  nextTemplate: string;
};

const correctionStates: Record<string, string> = {
  atividade: 'AWAITING_ACTIVITY',
  cidade: 'AWAITING_CITY',
  faturamento: 'AWAITING_REVENUE',
  sócios: 'AWAITING_PARTNERS',
  socios: 'AWAITING_PARTNERS',
  funcionários: 'AWAITING_EMPLOYEES',
  funcionarios: 'AWAITING_EMPLOYEES',
  prazo: 'AWAITING_DEADLINE',
};

@Injectable()
export class QualificationEngine {
  constructor(
    private readonly templates: MessageTemplateFactory = new MessageTemplateFactory(),
  ) {}

  async handleInbound(input: InboundQualificationInput) {
    const text = input.text?.trim() ?? '';
    const normalized = this.normalize(text);
    if (this.isOptOut(normalized)) return this.optOut(input);
    if (this.requestsHuman(normalized)) {
      return this.transferToHuman(input, 'CONTACT_REQUESTED_HUMAN');
    }

    return withTransaction(async (repositories) => {
      const scope = { organizationId: input.organizationId };
      const conversation = await repositories.conversations.findByIdWithDetails(
        scope,
        input.conversationId,
      );
      if (
        !conversation ||
        ['PAUSED', 'WAITING_HUMAN', 'CLOSED'].includes(
          conversation.automationState,
        ) ||
        conversation.contact.optedOutAt
      ) {
        return;
      }

      if (conversation.automationState === 'NEW') {
        const services = await repositories.services.listActive(scope);
        if (!services.length) {
          return this.transferToHuman(input, 'NO_ACTIVE_SERVICE');
        }
        await repositories.conversations.transitionAutomation(
          scope,
          conversation.id,
          'AWAITING_SERVICE',
          { reason: 'FLOW_STARTED', resetFailureCount: true },
        );
        await this.enqueueReply(
          repositories,
          input,
          await this.templates.render(input.organizationId, 'welcome', {
            services: services
              .map((service, index) => `${index + 1}. ${service.name}`)
              .join('\n'),
          }),
        );
        return;
      }

      if (conversation.automationState === 'AWAITING_SERVICE') {
        const services = await repositories.services.listActive(scope);
        const service = this.matchService(services, normalized);
        if (!service) {
          return this.invalid(input, conversation.automationFailureCount, {
            guidance:
              'Informe o nome ou o número de um dos serviços apresentados.',
          });
        }
        const stage =
          await repositories.pipelines.findDefaultInitialStage(scope);
        if (!stage)
          return this.transferToHuman(input, 'PIPELINE_NOT_CONFIGURED');
        const lead =
          conversation.lead ??
          (await repositories.leads.create(scope, {
            contactId: input.contactId,
            serviceId: service.id,
            pipelineStageId: stage.id,
            source: 'WHATSAPP',
          }));
        await repositories.conversations.attachLead(
          scope,
          conversation.id,
          lead.id,
        );
        await repositories.leads.upsertQualification(scope, lead.id, {
          status: 'IN_PROGRESS',
          answers: {},
        });
        await repositories.leads.recordHistory(scope, lead.id, {
          action: 'LEAD_CREATED',
          after: { source: 'WHATSAPP', serviceId: service.id },
        });
        await repositories.outbox.enqueue(scope, {
          type: 'DOMAIN_EVENT',
          payload: {
            eventName: 'LeadCreated',
            aggregateType: 'Lead',
            aggregateId: lead.id,
            organizationId: input.organizationId,
            occurredAt: new Date().toISOString(),
          },
        });
        await this.transitionAndAsk(
          repositories,
          input,
          conversation.id,
          'AWAITING_ACTIVITY',
          'ask_activity',
        );
        return;
      }

      const correction = normalized.match(/^corrigir\s+(.+)$/)?.[1];
      if (correction && correctionStates[correction]) {
        const state = correctionStates[correction];
        await this.transitionAndAsk(
          repositories,
          input,
          conversation.id,
          state,
          this.templateForState(state),
        );
        return;
      }

      if (!conversation.leadId) {
        return this.transferToHuman(input, 'LEAD_NOT_ASSOCIATED');
      }
      if (conversation.automationState === 'AWAITING_CONFIRMATION') {
        if (!this.isYes(normalized)) {
          return this.invalid(input, conversation.automationFailureCount, {
            guidance:
              'Responda sim para confirmar ou use “corrigir” seguido do campo.',
          });
        }
        await repositories.leads.update(scope, conversation.leadId, {
          status: 'QUALIFIED',
          automationActive: false,
        });
        await repositories.leads.upsertQualification(
          scope,
          conversation.leadId,
          { status: 'QUALIFIED', qualifiedAt: new Date() },
        );
        await repositories.leads.recordHistory(scope, conversation.leadId, {
          action: 'LEAD_QUALIFIED',
        });
        await repositories.outbox.enqueue(scope, {
          type: 'DOMAIN_EVENT',
          payload: {
            eventName: 'LeadQualified',
            aggregateType: 'Lead',
            aggregateId: conversation.leadId,
            organizationId: input.organizationId,
            occurredAt: new Date().toISOString(),
          },
        });
        const recipients =
          await repositories.users.listNotificationRecipients(scope);
        await repositories.notifications.createMany(scope, {
          userIds: recipients.map((recipient) => recipient.id),
          type: 'LEAD_QUALIFIED',
          entityType: 'Lead',
          entityId: conversation.leadId,
          title: 'Novo lead qualificado aguardando atendimento.',
        });
        await repositories.conversations.requestHuman(
          scope,
          conversation.id,
          'LEAD_QUALIFIED',
        );
        await this.enqueueReply(
          repositories,
          input,
          await this.templates.render(input.organizationId, 'qualified'),
        );
        return;
      }

      const parsed = this.parseStep(conversation.automationState, text);
      if (!parsed) {
        return this.invalid(input, conversation.automationFailureCount, {
          guidance: this.guidanceForState(conversation.automationState),
        });
      }
      const lead = await repositories.leads.findWithQualification(
        scope,
        conversation.leadId,
      );
      const answers = this.answersObject(lead?.qualification?.answers);
      answers[parsed.answerKey] = parsed.value;
      await repositories.leads.upsertQualification(scope, conversation.leadId, {
        status: 'IN_PROGRESS',
        answers: answers as Prisma.InputJsonValue,
      });
      await this.transitionAndAsk(
        repositories,
        input,
        conversation.id,
        parsed.nextState,
        parsed.nextTemplate,
      );
    });
  }

  private async transitionAndAsk(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversationId: string,
    state: string,
    template: string,
  ) {
    await repositories.conversations.transitionAutomation(
      { organizationId: input.organizationId },
      conversationId,
      state,
      { reason: 'ANSWER_ACCEPTED', resetFailureCount: true },
    );
    await this.enqueueReply(
      repositories,
      input,
      await this.templates.render(input.organizationId, template),
    );
  }

  private async invalid(
    input: InboundQualificationInput,
    currentFailures: number,
    variables: Record<string, string>,
  ) {
    if (currentFailures + 1 >= 3) {
      return this.transferToHuman(input, 'TOO_MANY_INVALID_ANSWERS');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: input.organizationId };
      const conversation = await repositories.conversations.findById(
        scope,
        input.conversationId,
      );
      if (!conversation) return;
      await repositories.conversations.transitionAutomation(
        scope,
        conversation.id,
        conversation.automationState,
        { reason: 'INVALID_ANSWER', incrementFailureCount: true },
      );
      await this.enqueueReply(
        repositories,
        input,
        await this.templates.render(input.organizationId, 'invalid', variables),
      );
    });
  }

  private async transferToHuman(
    input: InboundQualificationInput,
    reason: string,
  ) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: input.organizationId };
      await repositories.conversations.requestHuman(
        scope,
        input.conversationId,
        reason,
      );
      await repositories.followUps.cancelPendingForConversation(
        scope,
        input.conversationId,
        reason,
      );
      await this.enqueueReply(
        repositories,
        input,
        await this.templates.render(input.organizationId, 'human'),
      );
    });
  }

  private async optOut(input: InboundQualificationInput) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: input.organizationId };
      await repositories.contacts.setOptOut(
        scope,
        input.contactId,
        true,
        'CONTACT_REQUEST',
      );
      await repositories.conversations.pauseAutomation(
        scope,
        input.conversationId,
        { reason: 'CONTACT_OPT_OUT' },
      );
      await repositories.followUps.cancelPendingForConversation(
        scope,
        input.conversationId,
        'CONTACT_OPT_OUT',
      );
      await this.enqueueReply(
        repositories,
        input,
        await this.templates.render(input.organizationId, 'opt_out'),
      );
    });
  }

  private async enqueueReply(
    repositories: Repositories,
    input: InboundQualificationInput,
    text: string,
  ) {
    const scope = { organizationId: input.organizationId };
    const clientMessageId = randomUUID();
    const conversation = await repositories.conversations.findByIdWithDetails(
      scope,
      input.conversationId,
    );
    if (!conversation) return;
    const message = await repositories.messages.create(scope, {
      conversationId: input.conversationId,
      whatsappInstanceId: input.whatsappInstanceId,
      clientMessageId,
      direction: 'OUTBOUND',
      type: 'TEXT',
      status: 'QUEUED',
      content: text,
    });
    await repositories.outbox.enqueue(scope, {
      type: 'WHATSAPP_SEND_TEXT',
      conversationId: input.conversationId,
      messageId: message.id,
      payload: {
        organizationId: input.organizationId,
        messageId: message.id,
        clientMessageId,
        recipientPhone: conversation.contact.phone,
        text,
        provider: conversation.whatsappInstance?.provider ?? 'UAZAPI',
        externalInstanceId:
          conversation.whatsappInstance?.externalInstanceId ?? '',
      },
    });
  }

  private parseStep(state: string, text: string): StepResult | null {
    const normalized = this.normalize(text);
    if (state === 'AWAITING_ACTIVITY' && text.length >= 2) {
      return {
        answerKey: 'activity',
        value: text,
        nextState: 'AWAITING_CITY',
        nextTemplate: 'ask_city',
      };
    }
    if (state === 'AWAITING_CITY' && /^.+[/,-]\s*[a-zA-Z]{2}$/.test(text)) {
      return {
        answerKey: 'cityState',
        value: text,
        nextState: 'AWAITING_REVENUE',
        nextTemplate: 'ask_revenue',
      };
    }
    if (state === 'AWAITING_REVENUE') {
      const revenue = Number(text.replace(/[^\d,]/g, '').replace(',', '.'));
      if (revenue > 0) {
        return {
          answerKey: 'monthlyRevenue',
          value: revenue,
          nextState: 'AWAITING_PARTNERS',
          nextTemplate: 'ask_partners',
        };
      }
    }
    if (state === 'AWAITING_PARTNERS') {
      const partners = Number.parseInt(text, 10);
      if (partners >= 1 && partners <= 50) {
        return {
          answerKey: 'partners',
          value: partners,
          nextState: 'AWAITING_EMPLOYEES',
          nextTemplate: 'ask_employees',
        };
      }
    }
    if (state === 'AWAITING_EMPLOYEES') {
      if (this.isYes(normalized) || this.isNo(normalized)) {
        return {
          answerKey: 'hasEmployees',
          value: this.isYes(normalized),
          nextState: 'AWAITING_DEADLINE',
          nextTemplate: 'ask_deadline',
        };
      }
    }
    if (state === 'AWAITING_DEADLINE' && text.length >= 2) {
      return {
        answerKey: 'deadline',
        value: text,
        nextState: 'AWAITING_CONFIRMATION',
        nextTemplate: 'confirm',
      };
    }
    return null;
  }

  private matchService<T extends { name: string }>(
    services: T[],
    answer: string,
  ): T | undefined {
    if (!answer) return undefined;
    const index = Number.parseInt(answer, 10);
    if (index >= 1 && index <= services.length) return services[index - 1];
    return services.find((service) =>
      this.normalize(service.name).includes(answer),
    );
  }

  private answersObject(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? { ...(value as Record<string, unknown>) }
      : {};
  }

  private templateForState(state: string): string {
    return (
      {
        AWAITING_ACTIVITY: 'ask_activity',
        AWAITING_CITY: 'ask_city',
        AWAITING_REVENUE: 'ask_revenue',
        AWAITING_PARTNERS: 'ask_partners',
        AWAITING_EMPLOYEES: 'ask_employees',
        AWAITING_DEADLINE: 'ask_deadline',
      }[state] ?? 'confirm'
    );
  }

  private guidanceForState(state: string): string {
    if (state === 'AWAITING_CITY') return 'Use o formato Cidade/UF.';
    if (state === 'AWAITING_REVENUE') return 'Informe um valor maior que zero.';
    if (state === 'AWAITING_PARTNERS') return 'Informe um número entre 1 e 50.';
    if (state === 'AWAITING_EMPLOYEES') return 'Responda sim ou não.';
    return 'Responda novamente à pergunta anterior.';
  }

  private normalize(value: string) {
    return value
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .trim()
      .toLowerCase();
  }

  private isYes(value: string) {
    return ['sim', 's', 'yes', '1'].includes(value);
  }

  private isNo(value: string) {
    return ['nao', 'n', 'no', '0'].includes(value);
  }

  private isOptOut(value: string) {
    return [
      'sair',
      'parar',
      'cancelar mensagens',
      'nao quero receber',
      'remover meu contato',
    ].some((keyword) => value.includes(keyword));
  }

  private requestsHuman(value: string) {
    return (
      value.includes('falar com humano') ||
      /(?:^|\s)(?:atendente|humano|pessoa|consultor)(?:\s|$)/.test(value)
    );
  }
}

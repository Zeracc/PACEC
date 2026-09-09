import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { ChoiceOption } from '@pacec/contracts';
import {
  type Prisma,
  type Repositories,
  withTransaction,
} from '@pacec/database';

import { AppointmentSchedulingService } from '../appointments/appointment-scheduling.service.js';
import { followUpRules, scheduleAfter } from '../followups/rules.js';
import { MessageTemplateFactory } from './template.factory.js';

type InboundQualificationInput = {
  organizationId: string;
  contactId: string;
  conversationId: string;
  whatsappInstanceId: string;
  text?: string;
  selectionId?: string;
};

type OutboundReply =
  | string
  | {
      kind: 'choice';
      body: string;
      options: ChoiceOption[];
      presentation?: 'auto' | 'button' | 'list';
      footer?: string;
      listButton?: string;
    };

type StepResult = {
  answerKey: QualificationField;
  value: string | number | boolean;
};

const stateRegions = {
  norte: [
    ['AC', 'Acre'],
    ['AP', 'Amapá'],
    ['AM', 'Amazonas'],
    ['PA', 'Pará'],
    ['RO', 'Rondônia'],
    ['RR', 'Roraima'],
    ['TO', 'Tocantins'],
  ],
  nordeste: [
    ['AL', 'Alagoas'],
    ['BA', 'Bahia'],
    ['CE', 'Ceará'],
    ['MA', 'Maranhão'],
    ['PB', 'Paraíba'],
    ['PE', 'Pernambuco'],
    ['PI', 'Piauí'],
    ['RN', 'Rio Grande do Norte'],
    ['SE', 'Sergipe'],
  ],
  centro_oeste: [
    ['DF', 'Distrito Federal'],
    ['GO', 'Goiás'],
    ['MT', 'Mato Grosso'],
    ['MS', 'Mato Grosso do Sul'],
  ],
  sudeste: [
    ['ES', 'Espírito Santo'],
    ['MG', 'Minas Gerais'],
    ['RJ', 'Rio de Janeiro'],
    ['SP', 'São Paulo'],
  ],
  sul: [
    ['PR', 'Paraná'],
    ['RS', 'Rio Grande do Sul'],
    ['SC', 'Santa Catarina'],
  ],
} as const;

type StateRegion = keyof typeof stateRegions;

const regionLabels: Record<StateRegion, string> = {
  norte: 'Norte',
  nordeste: 'Nordeste',
  centro_oeste: 'Centro-Oeste',
  sudeste: 'Sudeste',
  sul: 'Sul',
};

const brazilianStates = Object.entries(stateRegions).flatMap(
  ([region, states]) =>
    states.map(([code, name]) => ({
      code,
      name,
      region: region as StateRegion,
    })),
);

const qualificationFields = [
  'name',
  'activity',
  'cityState',
  'monthlyRevenue',
  'partners',
  'hasEmployees',
  'deadline',
  'notes',
] as const;

type QualificationField = (typeof qualificationFields)[number];

const fieldDefinitions: Record<
  QualificationField,
  { state: string; template: string; guidance: string }
> = {
  name: {
    state: 'AWAITING_NAME',
    template: 'ask_name',
    guidance: 'Informe seu nome com pelo menos duas palavras.',
  },
  activity: {
    state: 'AWAITING_ACTIVITY',
    template: 'ask_activity',
    guidance: 'Descreva a principal atividade da empresa.',
  },
  cityState: {
    state: 'AWAITING_CITY',
    template: 'ask_city',
    guidance:
      'Informe a cidade e a sigla do estado, por exemplo Campinas/SP. Se enviar apenas a cidade, perguntaremos o estado em seguida.',
  },
  monthlyRevenue: {
    state: 'AWAITING_REVENUE',
    template: 'ask_revenue',
    guidance: 'Informe um valor maior que zero.',
  },
  partners: {
    state: 'AWAITING_PARTNERS',
    template: 'ask_partners',
    guidance: 'Informe um número entre 1 e 50.',
  },
  hasEmployees: {
    state: 'AWAITING_EMPLOYEES',
    template: 'ask_employees',
    guidance: 'Toque em “Sim” ou “Não”.',
  },
  deadline: {
    state: 'AWAITING_DEADLINE',
    template: 'ask_deadline',
    guidance: 'Informe uma data no formato DD/MM/AAAA.',
  },
  notes: {
    state: 'AWAITING_NOTES',
    template: 'ask_notes',
    guidance: 'Escreva uma observação ou responda “sem observações”.',
  },
};

const correctionFields: Record<string, QualificationField> = {
  nome: 'name',
  atividade: 'activity',
  cidade: 'cityState',
  faturamento: 'monthlyRevenue',
  sócios: 'partners',
  socios: 'partners',
  funcionários: 'hasEmployees',
  funcionarios: 'hasEmployees',
  data: 'deadline',
  prazo: 'deadline',
  observações: 'notes',
  observacoes: 'notes',
};

@Injectable()
export class QualificationEngine {
  constructor(
    private readonly templates: MessageTemplateFactory = new MessageTemplateFactory(),
    private readonly scheduling: AppointmentSchedulingService = new AppointmentSchedulingService(),
  ) {}

  async handleInbound(
    input: InboundQualificationInput,
    repositories?: Repositories,
  ) {
    if (repositories) {
      return this.handleInboundWithRepositories(repositories, input);
    }
    return withTransaction((transactionRepositories) =>
      this.handleInboundWithRepositories(transactionRepositories, input),
    );
  }

  private async handleInboundWithRepositories(
    repositories: Repositories,
    input: InboundQualificationInput,
  ) {
    const text = input.text?.trim() ?? '';
    const normalized = this.normalize(text);
    if (this.isOptOut(normalized)) return this.optOut(repositories, input);
    if (this.requestsHuman(normalized)) {
      return this.transferToHuman(
        repositories,
        input,
        'CONTACT_REQUESTED_HUMAN',
      );
    }

    const scope = { organizationId: input.organizationId };
    const conversation = await repositories.conversations.findByIdWithDetails(
      scope,
      input.conversationId,
    );
    if (!conversation || conversation.contact.optedOutAt) return;
    if (
      await this.recoverLegacyQualifiedMeeting(
        repositories,
        input,
        conversation,
        text,
        normalized,
      )
    ) {
      return;
    }
    if (
      conversation.automationState === 'WAITING_HUMAN' &&
      conversation.automationPauseReason === 'TOO_MANY_INVALID_ANSWERS' &&
      !conversation.leadId &&
      (this.isGreeting(normalized) || this.requestsServices(normalized))
    ) {
      await repositories.conversations.resumeAutomation(
        scope,
        conversation.id,
        'AWAITING_SERVICE',
      );
      return this.offerServices(
        repositories,
        input,
        conversation.id,
        'SERVICE_MENU_RECOVERED',
      );
    }
    const conversationContext = this.contextObject(
      conversation.automationContext,
    );
    const isActiveRescheduleInteraction =
      conversation.automationState === 'AWAITING_MEETING_SLOT' &&
      typeof conversationContext.reschedulingAppointmentId === 'string' &&
      (this.requestsReschedule(normalized) ||
        this.requestsAppointmentCancellation(normalized) ||
        this.isPostAppointmentQuestion(text, normalized));
    const isMeetingServiceMenuRequest =
      conversation.automationState === 'AWAITING_MEETING_SLOT' &&
      this.requestsServices(normalized);
    if (
      ['MEETING_SCHEDULED', 'MEETING_CANCELED'].includes(
        conversation.automationState,
      ) ||
      isActiveRescheduleInteraction ||
      isMeetingServiceMenuRequest
    ) {
      return this.handlePostAppointmentMessage(
        repositories,
        input,
        conversation,
        text,
        normalized,
      );
    }
    if (conversation.leadId && this.isProfessionalQuestion(text, normalized)) {
      return this.handleProfessionalQuestion(
        repositories,
        input,
        conversation,
        text,
      );
    }
    if (
      ['PAUSED', 'WAITING_HUMAN', 'CLOSED'].includes(
        conversation.automationState,
      )
    ) {
      return;
    }

    if (conversation.automationState === 'NEW') {
      return this.offerServices(
        repositories,
        input,
        conversation.id,
        'FLOW_STARTED',
        'welcome',
      );
    }

    if (conversation.automationState === 'AWAITING_SERVICE') {
      const services = await repositories.services.listActive(scope);
      if (!services.length) {
        return this.transferToHuman(repositories, input, 'NO_ACTIVE_SERVICE');
      }
      if (this.isGreeting(normalized) || this.requestsServices(normalized)) {
        return this.offerServices(
          repositories,
          input,
          conversation.id,
          'SERVICE_MENU_REQUESTED',
        );
      }
      const service = this.matchService(
        services,
        normalized,
        input.selectionId,
      );
      if (!service) {
        return this.invalid(
          repositories,
          input,
          conversation.automationFailureCount,
          {
            guidance:
              'Informe o nome ou o número de um dos serviços apresentados.',
          },
          await this.serviceMenuReply(
            repositories,
            input,
            services,
            'service_menu_retry',
          ),
        );
      }
      return this.offerServiceEstimate(
        repositories,
        input,
        conversation.id,
        service,
      );
    }

    if (conversation.automationState === 'AWAITING_SERVICE_CONFIRMATION') {
      const context = this.contextObject(conversation.automationContext);
      const services = await repositories.services.listActive(scope);
      const service = services.find(
        (candidate) => candidate.id === context.pendingServiceId,
      );
      if (!service) {
        return this.offerServices(
          repositories,
          input,
          conversation.id,
          'PENDING_SERVICE_UNAVAILABLE',
        );
      }
      if (
        input.selectionId === 'service-estimate:no' ||
        this.isNo(normalized)
      ) {
        await repositories.conversations.setAutomationContext(
          scope,
          conversation.id,
          {},
        );
        return this.offerServices(
          repositories,
          input,
          conversation.id,
          'SERVICE_ESTIMATE_DECLINED',
          'service_declined',
        );
      }
      if (
        input.selectionId !== 'service-estimate:yes' &&
        !this.isYes(normalized)
      ) {
        return this.offerServiceEstimate(
          repositories,
          input,
          conversation.id,
          service,
          'Toque em “Quero continuar” ou “Agora não”.',
        );
      }

      const stage = await repositories.pipelines.findDefaultInitialStage(scope);
      if (!stage)
        return this.transferToHuman(
          repositories,
          input,
          'PIPELINE_NOT_CONFIGURED',
        );
      let lead =
        conversation.lead?.serviceId === service.id
          ? conversation.lead
          : await repositories.leads.findActiveForContactAndService(
              scope,
              input.contactId,
              service.id,
            );
      const isNewLead = !lead;
      lead ??= await repositories.leads.create(scope, {
        contactId: input.contactId,
        serviceId: service.id,
        pipelineStageId: stage.id,
        source: 'WHATSAPP',
      });
      await repositories.conversations.attachLead(
        scope,
        conversation.id,
        lead.id,
      );
      await this.movePipelineStage(
        repositories,
        input.organizationId,
        lead.id,
        lead.pipelineStageId,
        'Em qualificação',
      );
      const workflow = this.configuredFields(
        service.qualificationFields,
        service.requiresMeeting,
      );
      await repositories.conversations.setAutomationContext(
        scope,
        conversation.id,
        {
          qualificationFields: workflow,
          serviceId: service.id,
        },
      );
      const existingQualification =
        await repositories.leads.findWithQualification(scope, lead.id);
      if (!existingQualification?.qualification) {
        await repositories.leads.upsertQualification(scope, lead.id, {
          status: 'IN_PROGRESS',
          answers: {},
        });
      }
      if (isNewLead) {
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
      }
      await this.transitionToFieldOrConfirmation(
        repositories,
        input,
        conversation.id,
        workflow[0],
      );
      return;
    }

    if (!conversation.leadId) {
      return this.transferToHuman(repositories, input, 'LEAD_NOT_ASSOCIATED');
    }
    const lead = await repositories.leads.findWithQualification(
      scope,
      conversation.leadId,
    );
    if (!lead) {
      return this.transferToHuman(repositories, input, 'LEAD_NOT_ASSOCIATED');
    }
    const workflow = this.workflowFields(
      conversation.automationContext,
      lead.service?.qualificationFields,
      Boolean(lead.service?.requiresMeeting),
    );

    if (conversation.automationState === 'AWAITING_MEETING_SLOT') {
      return this.scheduleMeeting(repositories, input, conversation, lead);
    }

    if (conversation.automationState === 'AWAITING_STATE_REGION') {
      return this.handleStateRegion(
        repositories,
        input,
        conversation,
        lead,
        workflow,
      );
    }

    if (conversation.automationState === 'AWAITING_STATE') {
      return this.handleState(
        repositories,
        input,
        conversation,
        lead,
        workflow,
      );
    }

    if (conversation.automationState === 'AWAITING_CORRECTION') {
      const correctionField = this.selectedCorrection(
        workflow,
        input.selectionId,
        normalized,
      );
      if (!correctionField) {
        return this.offerCorrectionFields(
          repositories,
          input,
          conversation,
          workflow,
          true,
        );
      }
      await this.transitionToFieldOrConfirmation(
        repositories,
        input,
        conversation.id,
        correctionField,
      );
      return;
    }

    if (
      conversation.automationState === 'AWAITING_NOTES' &&
      input.selectionId === 'notes:add'
    ) {
      await this.enqueueReply(
        repositories,
        input,
        await this.templates.render(
          input.organizationId,
          'ask_notes_detail',
          {},
          repositories,
        ),
      );
      return;
    }

    const correction = normalized.match(/^corrigir\s+(.+)$/)?.[1];
    const correctionField = correction ? correctionFields[correction] : null;
    if (correctionField && workflow.includes(correctionField)) {
      await this.transitionToFieldOrConfirmation(
        repositories,
        input,
        conversation.id,
        correctionField,
      );
      return;
    }

    if (conversation.automationState === 'AWAITING_CONFIRMATION') {
      if (input.selectionId === 'confirm:correct' || this.isNo(normalized)) {
        return this.offerCorrectionFields(
          repositories,
          input,
          conversation,
          workflow,
        );
      }
      if (input.selectionId !== 'confirm:yes' && !this.isYes(normalized)) {
        const guidance = 'Toque em “Sim, confirmar” ou “Não, corrigir”.';
        return this.invalid(
          repositories,
          input,
          conversation.automationFailureCount,
          { guidance },
          this.confirmationChoice(
            await this.templates.render(
              input.organizationId,
              'invalid',
              { guidance },
              repositories,
            ),
            workflow.length > 0,
          ),
        );
      }
      const requiresMeeting = Boolean(lead.service?.requiresMeeting);
      await this.movePipelineStage(
        repositories,
        input.organizationId,
        conversation.leadId,
        lead.pipelineStageId,
        requiresMeeting ? 'Aguardando agendamento' : 'Em qualificação',
      );
      await repositories.leads.update(scope, conversation.leadId, {
        status: 'QUALIFIED',
        automationActive: requiresMeeting,
      });
      await repositories.leads.upsertQualification(scope, conversation.leadId, {
        status: 'QUALIFIED',
        qualifiedAt: new Date(),
      });
      await repositories.leads.recordHistory(scope, conversation.leadId, {
        action: 'LEAD_QUALIFIED',
      });
      await repositories.followUps.cancelPendingForConversation(
        scope,
        conversation.id,
        'QUALIFICATION_COMPLETED',
        followUpRules.qualificationAbandoned.purpose,
      );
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
        title: requiresMeeting
          ? 'Novo lead qualificado aguardando agendamento.'
          : 'Novo lead qualificado aguardando atendimento.',
      });
      if (requiresMeeting && lead.service) {
        return this.offerMeetingSlots(
          repositories,
          input,
          conversation,
          lead.service,
        );
      }
      await this.scheduleLeadNurture(
        repositories,
        input.organizationId,
        conversation,
        lead,
      );
      await repositories.conversations.requestHuman(
        scope,
        conversation.id,
        'LEAD_QUALIFIED',
      );
      await this.enqueueReply(
        repositories,
        input,
        await this.templates.render(
          input.organizationId,
          'qualified',
          {},
          repositories,
        ),
      );
      return;
    }

    const currentField = this.fieldForState(conversation.automationState);
    if (currentField === 'cityState' && !this.parseCityState(text)) {
      const city = this.parseCityOnly(text);
      if (city) {
        return this.requestStateRegion(repositories, input, conversation, city);
      }
    }
    const parsed = this.parseStep(
      conversation.automationState,
      text,
      input.selectionId,
    );
    if (!parsed || !currentField || !workflow.includes(currentField)) {
      return this.invalid(
        repositories,
        input,
        conversation.automationFailureCount,
        {
          guidance: this.guidanceForState(conversation.automationState),
        },
        currentField
          ? await this.fieldPrompt(
              repositories,
              input.organizationId,
              currentField,
              `Não consegui entender. ${this.guidanceForState(
                conversation.automationState,
              )}`,
            )
          : undefined,
      );
    }
    await this.saveAnswerAndAdvance(
      repositories,
      input,
      conversation,
      lead,
      workflow,
      parsed,
    );
  }

  private async transitionToFieldOrConfirmation(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversationId: string,
    field?: QualificationField,
  ) {
    if (!field) {
      await this.offerConfirmation(repositories, input, conversationId);
      return;
    }
    const definition = fieldDefinitions[field];
    await repositories.conversations.transitionAutomation(
      { organizationId: input.organizationId },
      conversationId,
      definition.state,
      { reason: 'ANSWER_ACCEPTED', resetFailureCount: true },
    );
    await this.enqueueReply(
      repositories,
      input,
      await this.fieldPrompt(repositories, input.organizationId, field),
    );
    const conversation = await repositories.conversations.findById(
      { organizationId: input.organizationId },
      conversationId,
    );
    if (conversation?.leadId) {
      await repositories.followUps.schedule(
        { organizationId: input.organizationId },
        {
          conversationId,
          leadId: conversation.leadId,
          purpose: followUpRules.qualificationAbandoned.purpose,
          deduplicationKey: `qualification:${conversationId}:${definition.state}`,
          scheduledAt: scheduleAfter(
            followUpRules.qualificationAbandoned.delayMinutes,
          ),
          content: followUpRules.qualificationAbandoned.content,
        },
      );
    }
  }

  private async offerMeetingSlots(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: {
      id: string;
      automationContext: unknown;
    },
    service: {
      id: string;
      meetingDurationMinutes: number;
      meetingLeadTimeHours: number;
    },
    unavailable = false,
    rescheduling = false,
  ) {
    const slots = await this.scheduling.availableSlots(
      repositories,
      input.organizationId,
      service,
    );
    if (!slots.length) {
      return this.transferToHuman(
        repositories,
        input,
        'MEETING_AVAILABILITY_UNAVAILABLE',
      );
    }
    const scope = { organizationId: input.organizationId };
    await repositories.conversations.setAutomationContext(
      scope,
      conversation.id,
      {
        ...this.contextObject(conversation.automationContext),
        offeredMeetingSlots: slots.map((slot) => slot.startsAt.toISOString()),
      },
    );
    await repositories.conversations.transitionAutomation(
      scope,
      conversation.id,
      'AWAITING_MEETING_SLOT',
      {
        reason: unavailable
          ? 'MEETING_SLOT_UNAVAILABLE'
          : rescheduling
            ? 'APPOINTMENT_RESCHEDULE_REQUESTED'
            : 'MEETING_REQUIRED',
        resetFailureCount: true,
      },
    );
    await this.enqueueReply(repositories, input, {
      kind: 'choice',
      body: await this.templates.render(
        input.organizationId,
        unavailable
          ? 'meeting_slot_unavailable'
          : rescheduling
            ? 'meeting_reschedule_slots'
            : 'meeting_slots',
        {},
        repositories,
      ),
      options: slots.map((slot) => ({
        id: slot.id,
        title: slot.title,
        description: slot.description,
      })),
      presentation: 'list',
      footer: 'Você também pode responder com o número da opção.',
      listButton: 'Ver horários',
    });
  }

  private async offerServices(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversationId: string,
    reason = 'SERVICE_MENU_REQUESTED',
    templateCode = 'service_menu',
  ) {
    const scope = { organizationId: input.organizationId };
    const services = await repositories.services.listActive(scope);
    if (!services.length) {
      return this.transferToHuman(repositories, input, 'NO_ACTIVE_SERVICE');
    }
    await repositories.conversations.transitionAutomation(
      scope,
      conversationId,
      'AWAITING_SERVICE',
      { reason, resetFailureCount: true },
    );
    return this.enqueueReply(
      repositories,
      input,
      await this.serviceMenuReply(repositories, input, services, templateCode),
    );
  }

  private async serviceMenuReply(
    repositories: Repositories,
    input: InboundQualificationInput,
    services: Array<{
      id: string;
      name: string;
      description: string | null;
    }>,
    templateCode: string,
  ): Promise<OutboundReply> {
    return {
      kind: 'choice',
      body: await this.templates.render(
        input.organizationId,
        templateCode,
        {
          services: services
            .map((service, index) => `${index + 1}. ${service.name}`)
            .join('\n'),
        },
        repositories,
      ),
      options: services.map((service) => ({
        id: `service:${service.id}`,
        title: service.name,
        description: service.description ?? undefined,
      })),
      presentation: 'auto',
      footer: 'Você também pode responder com o número ou nome do serviço.',
      listButton: 'Ver serviços',
    };
  }

  private async offerServiceEstimate(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversationId: string,
    service: {
      id: string;
      name: string;
    },
    footer = 'O valor final será confirmado antes do pagamento.',
  ) {
    const scope = { organizationId: input.organizationId };
    const price = await repositories.servicePrices.currentForService(
      scope,
      service.id,
    );
    const totalInCents = price
      ? price.amountInCents + price.setupFeeInCents
      : null;
    const estimate = totalInCents
      ? `${this.formatCurrency(totalInCents)}${
          price?.billingCycle === 'MONTHLY' ? ' por mês' : ''
        }`
      : 'definido após uma breve análise, antes de qualquer pagamento';
    await repositories.conversations.setAutomationContext(
      scope,
      conversationId,
      { pendingServiceId: service.id },
    );
    await repositories.conversations.transitionAutomation(
      scope,
      conversationId,
      'AWAITING_SERVICE_CONFIRMATION',
      { reason: 'SERVICE_ESTIMATE_PRESENTED', resetFailureCount: true },
    );
    return this.enqueueReply(repositories, input, {
      kind: 'choice',
      body: await this.templates.render(
        input.organizationId,
        'service_estimate',
        { service: service.name, estimate },
        repositories,
      ),
      options: [
        { id: 'service-estimate:yes', title: 'Quero continuar' },
        { id: 'service-estimate:no', title: 'Agora não' },
      ],
      presentation: 'button',
      footer,
    });
  }

  private formatCurrency(amountInCents: number) {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    }).format(amountInCents / 100);
  }

  private async scheduleMeeting(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: {
      id: string;
      automationContext: unknown;
      automationFailureCount: number;
    },
    lead: {
      id: string;
      contactId: string;
      ownerId: string | null;
      service: {
        id: string;
        meetingDurationMinutes: number;
        meetingLeadTimeHours: number;
      } | null;
    },
  ) {
    if (!lead.service) {
      return this.transferToHuman(
        repositories,
        input,
        'MEETING_SERVICE_UNAVAILABLE',
      );
    }
    const context = this.contextObject(conversation.automationContext);
    const offered = Array.isArray(context.offeredMeetingSlots)
      ? context.offeredMeetingSlots.filter(
          (value): value is string => typeof value === 'string',
        )
      : [];
    const selected = this.selectedMeetingSlot(
      offered,
      input.selectionId,
      input.text?.trim() ?? '',
    );
    if (!selected) {
      return this.invalid(
        repositories,
        input,
        conversation.automationFailureCount,
        {
          guidance: 'Escolha um dos horários apresentados ou informe o número.',
        },
      );
    }
    const startsAt = new Date(selected);
    if (Number.isNaN(startsAt.getTime())) {
      return this.offerMeetingSlots(
        repositories,
        input,
        conversation,
        lead.service,
        true,
      );
    }
    const recipients = await repositories.users.listNotificationRecipients({
      organizationId: input.organizationId,
    });
    const reschedulingAppointmentId =
      typeof context.reschedulingAppointmentId === 'string'
        ? context.reschedulingAppointmentId
        : undefined;
    const previousAppointment = reschedulingAppointmentId
      ? await repositories.appointments.findById(
          { organizationId: input.organizationId },
          reschedulingAppointmentId,
        )
      : null;
    const isRescheduling = previousAppointment?.status === 'SCHEDULED';
    const appointment = isRescheduling
      ? await this.scheduling.reschedule(repositories, {
          organizationId: input.organizationId,
          appointmentId: previousAppointment.id,
          startsAt,
          service: lead.service,
          externalCalendarEventId: previousAppointment.externalCalendarEventId,
        })
      : await this.scheduling.book(repositories, {
          organizationId: input.organizationId,
          leadId: lead.id,
          conversationId: conversation.id,
          contactId: lead.contactId,
          service: lead.service,
          assignedUserId: lead.ownerId ?? recipients[0]?.id,
          startsAt,
          source: 'WHATSAPP',
        });
    if (!appointment) {
      return this.offerMeetingSlots(
        repositories,
        input,
        conversation,
        lead.service,
        true,
        isRescheduling,
      );
    }

    const scope = { organizationId: input.organizationId };
    const nextContext = { ...context };
    delete nextContext.reschedulingAppointmentId;
    await repositories.conversations.setAutomationContext(
      scope,
      conversation.id,
      {
        ...nextContext,
        offeredMeetingSlots: [],
        appointmentId: appointment.id,
      },
    );
    await repositories.conversations.transitionAutomation(
      scope,
      conversation.id,
      'MEETING_SCHEDULED',
      {
        reason: isRescheduling
          ? 'APPOINTMENT_RESCHEDULED'
          : 'MEETING_SCHEDULED',
        resetFailureCount: true,
      },
    );
    await repositories.leads.update(scope, lead.id, {
      automationActive: false,
      nextActionAt: appointment.startsAt,
    });
    await this.movePipelineStage(
      repositories,
      input.organizationId,
      lead.id,
      undefined,
      'Reunião agendada',
    );
    if (isRescheduling && previousAppointment) {
      await repositories.followUps.cancelPendingForAppointment(
        scope,
        appointment.id,
        'APPOINTMENT_RESCHEDULED',
      );
      await repositories.leads.recordHistory(scope, lead.id, {
        action: 'APPOINTMENT_RESCHEDULED',
        before: { startsAt: previousAppointment.startsAt.toISOString() },
        after: {
          appointmentId: appointment.id,
          startsAt: appointment.startsAt.toISOString(),
          source: 'WHATSAPP',
        },
      });
    } else {
      await repositories.leads.recordHistory(scope, lead.id, {
        action: 'APPOINTMENT_SCHEDULED',
        after: {
          appointmentId: appointment.id,
          startsAt: appointment.startsAt.toISOString(),
          source: 'WHATSAPP',
        },
      });
    }
    await repositories.outbox.enqueue(scope, {
      type: 'DOMAIN_EVENT',
      payload: {
        eventName: isRescheduling
          ? 'AppointmentRescheduled'
          : 'AppointmentScheduled',
        aggregateType: 'Appointment',
        aggregateId: appointment.id,
        organizationId: input.organizationId,
        occurredAt: new Date().toISOString(),
      },
    });
    await this.scheduleAppointmentReminders(
      repositories,
      input.organizationId,
      conversation.id,
      lead.id,
      appointment.id,
      appointment.startsAt,
      appointment.timezone,
    );
    await repositories.notifications.createMany(scope, {
      userIds: recipients.map((recipient) => recipient.id),
      type: isRescheduling
        ? 'APPOINTMENT_RESCHEDULED'
        : 'APPOINTMENT_SCHEDULED',
      entityType: 'Appointment',
      entityId: appointment.id,
      title: `${isRescheduling ? 'Reunião reagendada' : 'Nova reunião'}: ${this.scheduling.formatSlot(
        appointment.startsAt,
        appointment.timezone,
      )}.`,
    });
    await this.enqueueReply(
      repositories,
      input,
      await this.templates.render(
        input.organizationId,
        isRescheduling ? 'meeting_rescheduled' : 'meeting_scheduled',
        {
          date: this.scheduling.formatSlot(
            appointment.startsAt,
            appointment.timezone,
          ),
          details:
            appointment.meetingUrl ??
            appointment.meetingLocation ??
            'Os detalhes de acesso serão confirmados pelo escritório.',
        },
        repositories,
      ),
    );
  }

  private async scheduleLeadNurture(
    repositories: Repositories,
    organizationId: string,
    conversation: {
      id: string;
      leadId: string | null;
      assignedUserId: string | null;
    },
    lead: {
      id: string;
      pipelineStageId: string;
    },
  ) {
    const scope = { organizationId };
    const sequence = await repositories.followUpSequences.findActive(scope);
    const stage = await repositories.pipelines.findStage(
      scope,
      lead.pipelineStageId,
    );
    const eligibleStages = Array.isArray(sequence?.eligibleStages)
      ? sequence.eligibleStages.filter(
          (value): value is string => typeof value === 'string',
        )
      : [];
    if (
      !sequence?.steps.length ||
      (eligibleStages.length &&
        !eligibleStages.includes(lead.pipelineStageId) &&
        !eligibleStages.includes(stage?.name ?? ''))
    ) {
      return;
    }
    const firstStep = sequence.steps[0];
    if (!firstStep) return;
    const scheduledAt = new Date(Date.now() + firstStep.delayMinutes * 60_000);
    await repositories.followUps.schedule(scope, {
      conversationId: conversation.id,
      leadId: conversation.leadId ?? lead.id,
      assignedUserId: conversation.assignedUserId ?? undefined,
      sequenceId: sequence.id,
      stepPosition: firstStep.position,
      scheduledAt,
      purpose: 'LEAD_NURTURE',
    });
    await repositories.leads.update(scope, lead.id, {
      nextActionAt: scheduledAt,
    });
  }

  private async scheduleAppointmentReminders(
    repositories: Repositories,
    organizationId: string,
    conversationId: string,
    leadId: string,
    appointmentId: string,
    startsAt: Date,
    timezone: string,
  ) {
    const scope = { organizationId };
    const formatted = this.scheduling.formatSlot(startsAt, timezone);
    for (const reminder of followUpRules.appointmentReminders) {
      const scheduledAt = new Date(
        startsAt.getTime() - reminder.hoursBefore * 60 * 60_000,
      );
      if (scheduledAt <= new Date()) continue;
      await repositories.followUps.schedule(scope, {
        conversationId,
        leadId,
        appointmentId,
        purpose: 'APPOINTMENT_REMINDER',
        deduplicationKey: `appointment:${appointmentId}:${reminder.hoursBefore}h`,
        scheduledAt,
        content: `Lembrete: sua reunião é ${reminder.label}, em ${formatted}.`,
      });
    }
  }

  private selectedMeetingSlot(
    offered: string[],
    selectionId: string | undefined,
    text: string,
  ) {
    if (selectionId?.startsWith('appointment:')) {
      const selected = selectionId.slice('appointment:'.length);
      return offered.includes(selected) ? selected : undefined;
    }
    const index = Number.parseInt(text, 10);
    if (index >= 1 && index <= offered.length) return offered[index - 1];
    return undefined;
  }

  private contextObject(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? { ...(value as Record<string, unknown>) }
      : {};
  }

  private async saveAnswerAndAdvance(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: {
      id: string;
      leadId: string | null;
      automationContext: unknown;
    },
    lead: {
      id: string;
      qualification: { answers: unknown } | null;
    },
    workflow: QualificationField[],
    result: StepResult,
  ) {
    const scope = { organizationId: input.organizationId };
    const answers = this.answersObject(lead.qualification?.answers);
    answers[result.answerKey] = result.value;
    await repositories.leads.upsertQualification(scope, lead.id, {
      status: 'IN_PROGRESS',
      answers: answers as Prisma.InputJsonValue,
    });
    if (result.answerKey === 'name' && typeof result.value === 'string') {
      await repositories.contacts.updateName(
        scope,
        input.contactId,
        result.value,
      );
    }
    if (result.answerKey === 'cityState') {
      const context = this.contextObject(conversation.automationContext);
      delete context.pendingCity;
      delete context.pendingStateRegion;
      await repositories.conversations.setAutomationContext(
        scope,
        conversation.id,
        context as Prisma.InputJsonValue,
      );
    }
    const nextField = workflow[workflow.indexOf(result.answerKey) + 1];
    await this.transitionToFieldOrConfirmation(
      repositories,
      input,
      conversation.id,
      nextField,
    );
  }

  private async offerConfirmation(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversationId: string,
  ) {
    const scope = { organizationId: input.organizationId };
    const conversation = await repositories.conversations.findByIdWithDetails(
      scope,
      conversationId,
    );
    const lead = conversation?.leadId
      ? await repositories.leads.findWithQualification(
          scope,
          conversation.leadId,
        )
      : null;
    const workflow = this.workflowFields(
      conversation?.automationContext,
      lead?.service?.qualificationFields,
      Boolean(lead?.service?.requiresMeeting),
    );
    const summary = this.answerSummary(
      workflow,
      this.answersObject(lead?.qualification?.answers),
    );
    await repositories.conversations.transitionAutomation(
      scope,
      conversationId,
      'AWAITING_CONFIRMATION',
      { reason: 'ANSWER_ACCEPTED', resetFailureCount: true },
    );
    await this.enqueueReply(
      repositories,
      input,
      this.confirmationChoice(
        await this.templates.render(
          input.organizationId,
          'confirm',
          { summary },
          repositories,
        ),
        workflow.length > 0,
      ),
    );
  }

  private confirmationChoice(body: string, canCorrect = true): OutboundReply {
    return {
      kind: 'choice',
      body,
      options: canCorrect
        ? [
            { id: 'confirm:yes', title: 'Sim, confirmar' },
            { id: 'confirm:correct', title: 'Não, corrigir' },
          ]
        : [{ id: 'confirm:yes', title: 'Sim, continuar' }],
      presentation: 'button',
      footer: 'Toque em uma das opções para continuar.',
    };
  }

  private async fieldPrompt(
    repositories: Repositories,
    organizationId: string,
    field: QualificationField,
    bodyOverride?: string,
  ): Promise<OutboundReply> {
    const body =
      bodyOverride ??
      (await this.templates.render(
        organizationId,
        fieldDefinitions[field].template,
        {},
        repositories,
      ));
    if (field === 'hasEmployees') {
      return {
        kind: 'choice',
        body,
        options: [
          { id: 'boolean:yes', title: 'Sim' },
          { id: 'boolean:no', title: 'Não' },
        ],
        presentation: 'button',
        footer: 'Toque em uma opção. Você também pode escrever sim ou não.',
      };
    }
    if (field === 'notes') {
      return {
        kind: 'choice',
        body,
        options: [
          { id: 'notes:add', title: 'Adicionar observação' },
          { id: 'notes:none', title: 'Sem observações' },
        ],
        presentation: 'button',
        footer: 'Toque em uma opção para continuar.',
      };
    }
    return body;
  }

  private async requestStateRegion(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: { id: string; automationContext: unknown },
    city: string,
  ) {
    const scope = { organizationId: input.organizationId };
    await repositories.conversations.setAutomationContext(
      scope,
      conversation.id,
      {
        ...this.contextObject(conversation.automationContext),
        pendingCity: city,
        pendingStateRegion: null,
      },
    );
    await repositories.conversations.transitionAutomation(
      scope,
      conversation.id,
      'AWAITING_STATE_REGION',
      { reason: 'CITY_RECEIVED_WITHOUT_STATE', resetFailureCount: true },
    );
    await this.enqueueReply(
      repositories,
      input,
      this.stateRegionChoice(
        await this.templates.render(
          input.organizationId,
          'ask_state_region',
          { city },
          repositories,
        ),
      ),
    );
  }

  private async handleStateRegion(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: {
      id: string;
      leadId: string | null;
      automationContext: unknown;
      automationFailureCount: number;
    },
    lead: {
      id: string;
      qualification: { answers: unknown } | null;
    },
    workflow: QualificationField[],
  ) {
    const context = this.contextObject(conversation.automationContext);
    const city =
      typeof context.pendingCity === 'string' ? context.pendingCity : null;
    if (!city) {
      return this.transitionToFieldOrConfirmation(
        repositories,
        input,
        conversation.id,
        'cityState',
      );
    }
    const directState = this.selectedState(input.selectionId, input.text ?? '');
    if (directState) {
      return this.saveAnswerAndAdvance(
        repositories,
        input,
        conversation,
        lead,
        workflow,
        { answerKey: 'cityState', value: `${city}/${directState.code}` },
      );
    }
    const region = this.selectedRegion(input.selectionId, input.text ?? '');
    if (!region) {
      const guidance =
        'Selecione a região do estado ou escreva diretamente a sigla, como SP.';
      return this.invalid(
        repositories,
        input,
        conversation.automationFailureCount,
        { guidance },
        this.stateRegionChoice(
          await this.templates.render(
            input.organizationId,
            'invalid',
            { guidance },
            repositories,
          ),
        ),
      );
    }
    await repositories.conversations.setAutomationContext(
      { organizationId: input.organizationId },
      conversation.id,
      {
        ...context,
        pendingStateRegion: region,
      },
    );
    await repositories.conversations.transitionAutomation(
      { organizationId: input.organizationId },
      conversation.id,
      'AWAITING_STATE',
      { reason: 'STATE_REGION_SELECTED', resetFailureCount: true },
    );
    await this.enqueueReply(
      repositories,
      input,
      this.stateChoice(
        region,
        await this.templates.render(
          input.organizationId,
          'ask_state',
          { city },
          repositories,
        ),
      ),
    );
  }

  private async handleState(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: {
      id: string;
      leadId: string | null;
      automationContext: unknown;
      automationFailureCount: number;
    },
    lead: {
      id: string;
      qualification: { answers: unknown } | null;
    },
    workflow: QualificationField[],
  ) {
    const context = this.contextObject(conversation.automationContext);
    const city =
      typeof context.pendingCity === 'string' ? context.pendingCity : null;
    const region = this.isStateRegion(context.pendingStateRegion)
      ? context.pendingStateRegion
      : null;
    if (!city || !region) {
      return this.transitionToFieldOrConfirmation(
        repositories,
        input,
        conversation.id,
        'cityState',
      );
    }
    const state = this.selectedState(input.selectionId, input.text ?? '');
    if (!state) {
      const guidance = 'Selecione um estado da lista ou escreva a sigla.';
      return this.invalid(
        repositories,
        input,
        conversation.automationFailureCount,
        { guidance },
        this.stateChoice(
          region,
          await this.templates.render(
            input.organizationId,
            'invalid',
            { guidance },
            repositories,
          ),
        ),
      );
    }
    return this.saveAnswerAndAdvance(
      repositories,
      input,
      conversation,
      lead,
      workflow,
      { answerKey: 'cityState', value: `${city}/${state.code}` },
    );
  }

  private stateRegionChoice(body: string): OutboundReply {
    return {
      kind: 'choice',
      body,
      options: (Object.keys(regionLabels) as StateRegion[]).map((region) => ({
        id: `region:${region}`,
        title: regionLabels[region],
      })),
      presentation: 'list',
      footer: 'Se preferir, escreva diretamente a sigla do estado, como SP.',
      listButton: 'Selecionar região',
    };
  }

  private stateChoice(region: StateRegion, body: string): OutboundReply {
    return {
      kind: 'choice',
      body,
      options: stateRegions[region].map(([code, name]) => ({
        id: `state:${code}`,
        title: name,
        description: code,
      })),
      presentation: stateRegions[region].length <= 3 ? 'button' : 'list',
      footer: 'Você também pode escrever a sigla do estado.',
      listButton: 'Selecionar estado',
    };
  }

  private async offerCorrectionFields(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: {
      id: string;
      automationFailureCount: number;
    },
    workflow: QualificationField[],
    invalid = false,
  ) {
    if (!workflow.length) {
      const guidance =
        'Não há dados adicionais para corrigir nesta etapa. Toque em “Sim, continuar”.';
      return this.invalid(
        repositories,
        input,
        conversation.automationFailureCount,
        { guidance },
        this.confirmationChoice(
          await this.templates.render(
            input.organizationId,
            'invalid',
            { guidance },
            repositories,
          ),
          false,
        ),
      );
    }
    if (invalid && conversation.automationFailureCount + 1 >= 3) {
      return this.transferToHuman(
        repositories,
        input,
        'TOO_MANY_INVALID_ANSWERS',
      );
    }
    const body = await this.templates.render(
      input.organizationId,
      invalid ? 'invalid' : 'choose_correction',
      invalid ? { guidance: 'Toque no dado que deseja corrigir.' } : {},
      repositories,
    );
    await repositories.conversations.transitionAutomation(
      { organizationId: input.organizationId },
      conversation.id,
      'AWAITING_CORRECTION',
      {
        reason: invalid ? 'INVALID_CORRECTION_FIELD' : 'CORRECTION_REQUESTED',
        resetFailureCount: !invalid,
        incrementFailureCount: invalid,
      },
    );
    await this.enqueueReply(repositories, input, {
      kind: 'choice',
      body,
      options: workflow.map((field) => ({
        id: `correction:${field}`,
        title: this.fieldLabel(field),
      })),
      presentation: workflow.length <= 3 ? 'button' : 'list',
      footer: 'Toque no dado que deseja responder novamente.',
      listButton: 'Escolher dado',
    });
  }

  private selectedCorrection(
    workflow: QualificationField[],
    selectionId: string | undefined,
    normalizedText: string,
  ): QualificationField | undefined {
    if (selectionId?.startsWith('correction:')) {
      const selected = selectionId.slice('correction:'.length);
      return workflow.find((field) => field === selected);
    }
    const index = Number.parseInt(normalizedText, 10);
    if (index >= 1 && index <= workflow.length) return workflow[index - 1];
    const field = correctionFields[normalizedText];
    return field && workflow.includes(field) ? field : undefined;
  }

  private async invalid(
    repositories: Repositories,
    input: InboundQualificationInput,
    currentFailures: number,
    variables: Record<string, string>,
    retryReply?: OutboundReply,
  ) {
    if (currentFailures + 1 >= 3) {
      return this.transferToHuman(
        repositories,
        input,
        'TOO_MANY_INVALID_ANSWERS',
      );
    }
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
      retryReply ??
        (await this.templates.render(
          input.organizationId,
          'invalid',
          variables,
          repositories,
        )),
    );
  }

  private async recoverLegacyQualifiedMeeting(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: {
      id: string;
      leadId: string | null;
      automationState: string;
      automationPauseReason: string | null;
      automationContext: unknown;
    },
    text: string,
    normalized: string,
  ) {
    if (
      conversation.automationState !== 'WAITING_HUMAN' ||
      conversation.automationPauseReason !== 'LEAD_QUALIFIED' ||
      !conversation.leadId
    ) {
      return false;
    }
    const scope = { organizationId: input.organizationId };
    const lead = await repositories.leads.findWithQualification(
      scope,
      conversation.leadId,
    );
    if (
      lead?.status !== 'QUALIFIED' ||
      lead.qualification?.status !== 'QUALIFIED' ||
      !lead.service?.requiresMeeting
    ) {
      return false;
    }

    await repositories.conversations.resumeAutomation(
      scope,
      conversation.id,
      'AWAITING_CONFIRMATION',
    );
    await repositories.leads.update(scope, lead.id, {
      automationActive: true,
    });
    await this.movePipelineStage(
      repositories,
      input.organizationId,
      lead.id,
      lead.pipelineStageId,
      'Aguardando agendamento',
    );
    await repositories.leads.recordHistory(scope, lead.id, {
      action: 'MEETING_HANDOFF_RECOVERED',
      before: { automationState: 'WAITING_HUMAN' },
      after: { automationState: 'AWAITING_MEETING_SLOT' },
    });

    if (this.isProfessionalQuestion(text, normalized)) {
      await this.handleProfessionalQuestion(
        repositories,
        input,
        conversation,
        text,
      );
    }
    await this.offerMeetingSlots(
      repositories,
      input,
      conversation,
      lead.service,
    );
    return true;
  }

  private async handlePostAppointmentMessage(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: {
      id: string;
      leadId: string | null;
      automationContext: unknown;
      automationState: string;
    },
    text: string,
    normalized: string,
  ) {
    if (!conversation.leadId) {
      return this.transferToHuman(
        repositories,
        input,
        'POST_APPOINTMENT_LEAD_UNAVAILABLE',
      );
    }
    const scope = { organizationId: input.organizationId };
    const [appointment, lead] = await Promise.all([
      repositories.appointments.findLatestScheduledForConversation(
        scope,
        conversation.id,
      ),
      repositories.leads.findWithQualification(scope, conversation.leadId),
    ]);
    if (appointment) {
      await repositories.leads.update(scope, conversation.leadId, {
        nextActionAt: appointment.startsAt,
      });
    }

    if (this.requestsServices(normalized)) {
      if (appointment) {
        return this.enqueueReply(
          repositories,
          input,
          await this.templates.render(
            input.organizationId,
            'service_menu_active_appointment',
            {},
            repositories,
          ),
        );
      }
      const context = this.contextObject(conversation.automationContext);
      delete context.appointmentId;
      delete context.reschedulingAppointmentId;
      delete context.offeredMeetingSlots;
      await repositories.conversations.setAutomationContext(
        scope,
        conversation.id,
        context as Prisma.InputJsonObject,
      );
      return this.offerServices(repositories, input, conversation.id);
    }

    if (this.requestsReschedule(normalized)) {
      if (!lead?.service) {
        return this.transferToHuman(
          repositories,
          input,
          'APPOINTMENT_RESCHEDULE_SERVICE_UNAVAILABLE',
        );
      }
      const context = this.contextObject(conversation.automationContext);
      if (appointment) {
        context.reschedulingAppointmentId = appointment.id;
        context.appointmentId = appointment.id;
      } else {
        delete context.reschedulingAppointmentId;
        delete context.appointmentId;
      }
      await repositories.conversations.setAutomationContext(
        scope,
        conversation.id,
        context as Prisma.InputJsonObject,
      );
      return this.offerMeetingSlots(
        repositories,
        input,
        { ...conversation, automationContext: context },
        lead.service,
        false,
        Boolean(appointment),
      );
    }

    if (this.requestsAppointmentCancellation(normalized)) {
      if (!appointment) {
        return this.enqueueReply(
          repositories,
          input,
          await this.templates.render(
            input.organizationId,
            'meeting_canceled_status',
            {},
            repositories,
          ),
        );
      }
      await this.scheduling.cancel(repositories, {
        organizationId: input.organizationId,
        appointmentId: appointment.id,
        externalCalendarEventId: appointment.externalCalendarEventId,
        reason: 'Cancelada pelo cliente via WhatsApp',
      });
      await repositories.followUps.cancelPendingForAppointment(
        scope,
        appointment.id,
        'APPOINTMENT_CANCELED_BY_CONTACT',
      );
      await repositories.leads.update(scope, conversation.leadId, {
        automationActive: true,
        nextActionAt: null,
      });
      await this.movePipelineStage(
        repositories,
        input.organizationId,
        conversation.leadId,
        lead?.pipelineStageId,
        'Aguardando agendamento',
      );
      await repositories.conversations.transitionAutomation(
        scope,
        conversation.id,
        'MEETING_CANCELED',
        { reason: 'APPOINTMENT_CANCELED_BY_CONTACT' },
      );
      const context = this.contextObject(conversation.automationContext);
      delete context.appointmentId;
      delete context.reschedulingAppointmentId;
      await repositories.conversations.setAutomationContext(
        scope,
        conversation.id,
        context as Prisma.InputJsonObject,
      );
      await repositories.leads.recordHistory(scope, conversation.leadId, {
        action: 'APPOINTMENT_CANCELED',
        before: {
          appointmentId: appointment.id,
          startsAt: appointment.startsAt.toISOString(),
        },
        after: { reason: 'Cancelada pelo cliente via WhatsApp' },
      });
      const recipients =
        await repositories.users.listNotificationRecipients(scope);
      await repositories.notifications.createMany(scope, {
        userIds: recipients.map((recipient) => recipient.id),
        type: 'APPOINTMENT_CANCELED',
        entityType: 'Appointment',
        entityId: appointment.id,
        title: 'Reunião cancelada pelo cliente via WhatsApp.',
      });
      return this.enqueueReply(
        repositories,
        input,
        await this.templates.render(
          input.organizationId,
          'meeting_canceled',
          {},
          repositories,
        ),
      );
    }

    if (this.isPostAppointmentQuestion(text, normalized)) {
      return this.recordPostAppointmentQuestion(
        repositories,
        input,
        conversation.leadId,
        text,
        appointment,
      );
    }

    if (!appointment) {
      return this.enqueueReply(
        repositories,
        input,
        await this.templates.render(
          input.organizationId,
          'meeting_canceled_status',
          {},
          repositories,
        ),
      );
    }
    return this.enqueueReply(
      repositories,
      input,
      await this.templates.render(
        input.organizationId,
        'meeting_status',
        this.appointmentTemplateVariables(appointment),
        repositories,
      ),
    );
  }

  private async recordPostAppointmentQuestion(
    repositories: Repositories,
    input: InboundQualificationInput,
    leadId: string,
    question: string,
    appointment: {
      startsAt: Date;
      timezone: string;
      meetingUrl: string | null;
      meetingLocation: string | null;
    } | null,
  ) {
    const scope = { organizationId: input.organizationId };
    const alert = await repositories.leadAlerts.create(scope, {
      leadId,
      category: 'MEETING_QUESTION',
      severity: 'ATTENTION',
      content: question.slice(0, 2_000),
      source: 'WHATSAPP',
    });
    await repositories.leads.recordHistory(scope, leadId, {
      action: 'MEETING_QUESTION_RECORDED',
      after: { alertId: alert.id, category: alert.category },
    });
    const recipients =
      await repositories.users.listNotificationRecipients(scope);
    await repositories.notifications.createMany(scope, {
      userIds: recipients.map((recipient) => recipient.id),
      type: 'MEETING_QUESTION_RECORDED',
      entityType: 'Lead',
      entityId: leadId,
      title: 'Cliente enviou uma dúvida sobre a reunião.',
    });
    return this.enqueueReply(
      repositories,
      input,
      await this.templates.render(
        input.organizationId,
        appointment ? 'meeting_question_recorded' : 'meeting_question_pending',
        appointment ? this.appointmentTemplateVariables(appointment) : {},
        repositories,
      ),
    );
  }

  private appointmentTemplateVariables(appointment: {
    startsAt: Date;
    timezone: string;
    meetingUrl: string | null;
    meetingLocation: string | null;
  }) {
    return {
      date: this.scheduling.formatSlot(
        appointment.startsAt,
        appointment.timezone,
      ),
      details:
        appointment.meetingUrl ??
        appointment.meetingLocation ??
        'Os detalhes de acesso serão confirmados pelo escritório.',
    };
  }

  private async handleProfessionalQuestion(
    repositories: Repositories,
    input: InboundQualificationInput,
    conversation: {
      id: string;
      leadId: string | null;
      automationState: string;
      automationContext: unknown;
    },
    question: string,
  ) {
    if (!conversation.leadId) return;
    const scope = { organizationId: input.organizationId };
    const alert = await repositories.leadAlerts.create(scope, {
      leadId: conversation.leadId,
      category: 'PROFESSIONAL_REVIEW',
      severity: 'ATTENTION',
      content: question.slice(0, 2_000),
      source: 'WHATSAPP',
    });
    await repositories.leads.recordHistory(scope, conversation.leadId, {
      action: 'PROFESSIONAL_QUESTION_RECORDED',
      after: { alertId: alert.id, category: alert.category },
    });
    const recipients =
      await repositories.users.listNotificationRecipients(scope);
    await repositories.notifications.createMany(scope, {
      userIds: recipients.map((recipient) => recipient.id),
      type: 'LEAD_PROFESSIONAL_QUESTION',
      entityType: 'Lead',
      entityId: conversation.leadId,
      title: 'Lead possui dúvida para avaliação profissional.',
    });
    await this.enqueueReply(
      repositories,
      input,
      await this.templates.render(
        input.organizationId,
        'professional_question',
        {},
        repositories,
      ),
    );
    if (conversation.automationState === 'AWAITING_MEETING_SLOT') {
      const lead = await repositories.leads.findWithQualification(
        scope,
        conversation.leadId,
      );
      if (lead?.service) {
        await this.offerMeetingSlots(
          repositories,
          input,
          conversation,
          lead.service,
        );
      }
    }
  }

  private async transferToHuman(
    repositories: Repositories,
    input: InboundQualificationInput,
    reason: string,
  ) {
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
      'LEAD_NURTURE',
    );
    await this.enqueueReply(
      repositories,
      input,
      await this.templates.render(
        input.organizationId,
        'human',
        {},
        repositories,
      ),
    );
  }

  private async optOut(
    repositories: Repositories,
    input: InboundQualificationInput,
  ) {
    const scope = { organizationId: input.organizationId };
    await repositories.contacts.recordWhatsAppConsent(scope, {
      contactId: input.contactId,
      action: 'REVOKED',
      source: 'WHATSAPP_CONTACT_REQUEST',
      categories: ['SERVICE', 'UTILITY', 'MARKETING'],
      evidence: `conversation:${input.conversationId}`,
      occurredAt: new Date(),
      optOutReason: 'CONTACT_REQUEST',
    });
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
      await this.templates.render(
        input.organizationId,
        'opt_out',
        {},
        repositories,
      ),
      'OPT_OUT_CONFIRMATION',
    );
  }

  private async enqueueReply(
    repositories: Repositories,
    input: InboundQualificationInput,
    reply: OutboundReply,
    policyPurpose:
      'CUSTOMER_SERVICE' | 'OPT_OUT_CONFIRMATION' = 'CUSTOMER_SERVICE',
  ) {
    const scope = { organizationId: input.organizationId };
    const clientMessageId = randomUUID();
    const conversation = await repositories.conversations.findByIdWithDetails(
      scope,
      input.conversationId,
    );
    if (!conversation) return;
    const content =
      typeof reply === 'string'
        ? { kind: 'text' as const, text: reply }
        : reply;
    const text = content.kind === 'text' ? content.text : content.body;
    const message = await repositories.messages.create(scope, {
      conversationId: input.conversationId,
      whatsappInstanceId: input.whatsappInstanceId,
      clientMessageId,
      direction: 'OUTBOUND',
      type: content.kind === 'text' ? 'TEXT' : 'INTERACTIVE',
      status: 'QUEUED',
      content: text,
      rawPayload:
        content.kind === 'choice'
          ? ({
              kind: content.kind,
              options: content.options,
              presentation: content.presentation,
            } as Prisma.InputJsonValue)
          : undefined,
    });
    await repositories.outbox.enqueue(scope, {
      type: 'WHATSAPP_SEND',
      conversationId: input.conversationId,
      messageId: message.id,
      payload: {
        organizationId: input.organizationId,
        messageId: message.id,
        clientMessageId,
        recipientPhone: conversation.contact.phone,
        content,
        provider: conversation.whatsappInstance?.provider ?? 'UAZAPI',
        externalInstanceId:
          conversation.whatsappInstance?.externalInstanceId ?? '',
        policyPurpose,
      },
    });
  }

  private parseStep(
    state: string,
    text: string,
    selectionId?: string,
  ): StepResult | null {
    const normalized = this.normalize(text);
    if (
      state === 'AWAITING_NAME' &&
      /^[\p{L}][\p{L}\p{M}.'’-]+(?:\s+[\p{L}][\p{L}\p{M}.'’-]+)+$/u.test(
        text.trim(),
      )
    ) {
      return { answerKey: 'name', value: text.trim().replace(/\s+/g, ' ') };
    }
    if (state === 'AWAITING_ACTIVITY' && text.length >= 2) {
      return {
        answerKey: 'activity',
        value: text,
      };
    }
    const cityState = this.parseCityState(text);
    if (state === 'AWAITING_CITY' && cityState) {
      return {
        answerKey: 'cityState',
        value: cityState,
      };
    }
    if (state === 'AWAITING_REVENUE') {
      const revenue = Number(text.replace(/[^\d,]/g, '').replace(',', '.'));
      if (revenue > 0) {
        return {
          answerKey: 'monthlyRevenue',
          value: revenue,
        };
      }
    }
    if (state === 'AWAITING_PARTNERS') {
      const partners = Number.parseInt(text, 10);
      if (partners >= 1 && partners <= 50) {
        return {
          answerKey: 'partners',
          value: partners,
        };
      }
    }
    if (state === 'AWAITING_EMPLOYEES') {
      const selected =
        selectionId === 'boolean:yes'
          ? true
          : selectionId === 'boolean:no'
            ? false
            : undefined;
      if (
        selected !== undefined ||
        this.isYes(normalized) ||
        this.isNo(normalized)
      ) {
        return {
          answerKey: 'hasEmployees',
          value: selected ?? this.isYes(normalized),
        };
      }
    }
    const desiredDate = this.parseDesiredDate(text);
    if (state === 'AWAITING_DEADLINE' && desiredDate) {
      return {
        answerKey: 'deadline',
        value: desiredDate,
      };
    }
    if (
      state === 'AWAITING_NOTES' &&
      selectionId !== 'notes:add' &&
      (selectionId === 'notes:none' || text.length > 0) &&
      text.length <= 2_000
    ) {
      return {
        answerKey: 'notes',
        value:
          selectionId === 'notes:none' ||
          ['sem observacoes', 'nenhuma', 'nao'].includes(normalized)
            ? ''
            : text,
      };
    }
    return null;
  }

  private parseCityState(value: string): string | undefined {
    const text = value.trim().replace(/\s+/g, ' ');
    const separated = text.match(/^(.+?)\s*[/,]\s*([a-zA-Z]{2})$/);
    const hyphenated = text.match(/^(.+?)\s*-\s*([a-zA-Z]{2})$/);
    const spaced = text.match(/^(.+)\s+([a-zA-Z]{2})$/);
    const match = separated ?? hyphenated ?? spaced;
    if (!match) return undefined;
    const city = this.parseCityOnly(match[1] ?? '');
    const state = this.selectedState(undefined, match[2] ?? '');
    return city && state ? `${city}/${state.code}` : undefined;
  }

  private parseCityOnly(value: string): string | undefined {
    const city = value.trim().replace(/\s+/g, ' ');
    return /^[\p{L}][\p{L}\p{M}\s.'’-]{1,99}$/u.test(city) ? city : undefined;
  }

  private parseDesiredDate(value: string): string | undefined {
    const text = value.trim();
    const brazilian = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const year = Number(brazilian?.[3] ?? iso?.[1]);
    const month = Number(brazilian?.[2] ?? iso?.[2]);
    const day = Number(brazilian?.[1] ?? iso?.[3]);
    if (!year || !month || !day) return undefined;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return undefined;
    }
    const today = new Date();
    const todayUtc = Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate(),
    );
    return date.getTime() >= todayUtc
      ? date.toISOString().slice(0, 10)
      : undefined;
  }

  private selectedRegion(
    selectionId: string | undefined,
    text: string,
  ): StateRegion | undefined {
    const selected = selectionId?.startsWith('region:')
      ? selectionId.slice('region:'.length)
      : this.normalize(text).replaceAll('-', '_').replaceAll(' ', '_');
    return this.isStateRegion(selected) ? selected : undefined;
  }

  private isStateRegion(value: unknown): value is StateRegion {
    return (
      typeof value === 'string' &&
      Object.prototype.hasOwnProperty.call(stateRegions, value)
    );
  }

  private selectedState(selectionId: string | undefined, text: string) {
    const selectedCode = selectionId?.startsWith('state:')
      ? selectionId.slice('state:'.length).toUpperCase()
      : text.trim().toUpperCase();
    const normalizedText = this.normalize(text);
    return brazilianStates.find(
      (state) =>
        state.code === selectedCode ||
        this.normalize(state.name) === normalizedText,
    );
  }

  private matchService<T extends { name: string }>(
    services: T[],
    answer: string,
    selectionId?: string,
  ): T | undefined {
    if (selectionId?.startsWith('service:')) {
      const selectedId = selectionId.slice('service:'.length);
      return services.find(
        (service) =>
          'id' in service &&
          typeof service.id === 'string' &&
          service.id === selectedId,
      );
    }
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

  private configuredFields(
    value: unknown,
    requiresMeeting = false,
  ): QualificationField[] {
    const configured = Array.isArray(value)
      ? value.filter(
          (field, index): field is QualificationField =>
            typeof field === 'string' &&
            qualificationFields.includes(field as QualificationField) &&
            value.indexOf(field) === index,
        )
      : [...qualificationFields];
    if (!requiresMeeting) return configured;
    return ['name', 'cityState', 'activity', 'partners', 'monthlyRevenue'];
  }

  private workflowFields(
    context: unknown,
    serviceFields: unknown,
    requiresMeeting = false,
  ): QualificationField[] {
    if (
      context &&
      typeof context === 'object' &&
      'qualificationFields' in context
    ) {
      const stored = (context as { qualificationFields?: unknown })
        .qualificationFields;
      if (Array.isArray(stored)) {
        return this.configuredFields(stored, requiresMeeting);
      }
    }
    return this.configuredFields(serviceFields, requiresMeeting);
  }

  private fieldLabel(field: QualificationField): string {
    return {
      name: 'Nome',
      activity: 'Atividade',
      cityState: 'Cidade e estado',
      monthlyRevenue: 'Faturamento',
      partners: 'Quantidade de sócios',
      hasEmployees: 'Funcionários',
      deadline: 'Data desejada',
      notes: 'Observações',
    }[field];
  }

  private answerSummary(
    workflow: QualificationField[],
    answers: Record<string, unknown>,
  ): string {
    const lines = workflow
      .filter((field) => field in answers)
      .map((field) => {
        const value = answers[field];
        const formatted =
          field === 'hasEmployees'
            ? value
              ? 'Sim'
              : 'Não'
            : field === 'deadline' && typeof value === 'string'
              ? value.split('-').reverse().join('/')
              : field === 'monthlyRevenue' && typeof value === 'number'
                ? value.toLocaleString('pt-BR', {
                    style: 'currency',
                    currency: 'BRL',
                  })
                : value === ''
                  ? 'Nenhuma'
                  : String(value);
        return `• ${this.fieldLabel(field)}: ${formatted}`;
      });
    return lines.length
      ? lines.join('\n')
      : 'Nenhum dado adicional foi solicitado.';
  }

  private fieldForState(state: string): QualificationField | undefined {
    return qualificationFields.find(
      (field) => fieldDefinitions[field].state === state,
    );
  }

  private guidanceForState(state: string): string {
    const field = this.fieldForState(state);
    return field
      ? fieldDefinitions[field].guidance
      : 'Responda novamente à pergunta anterior.';
  }

  private normalize(value: string) {
    return value
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .trim()
      .toLowerCase();
  }

  private async movePipelineStage(
    repositories: Repositories,
    organizationId: string,
    leadId: string,
    currentStageId: string | undefined,
    stageName: string,
  ) {
    const scope = { organizationId };
    const target = await repositories.pipelines.findStageByName(
      scope,
      stageName,
    );
    if (!target || target.id === currentStageId) return;
    await repositories.leads.update(scope, leadId, {
      pipelineStageId: target.id,
    });
    await repositories.leads.recordHistory(scope, leadId, {
      action: 'PIPELINE_STAGE_CHANGED_AUTOMATICALLY',
      before: { pipelineStageId: currentStageId },
      after: { pipelineStageId: target.id, stageName },
    });
  }

  private isYes(value: string) {
    return ['sim', 's', 'yes', '1'].includes(value);
  }

  private isNo(value: string) {
    return ['nao', 'n', 'no', '0', '2'].includes(value);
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
      value.includes('falar com especialista') ||
      /(?:^|\s)(?:atendente|humano|pessoa|consultor|especialista)(?:\s|$)/.test(
        value,
      )
    );
  }

  private requestsServices(value: string) {
    return /^(?:servico|servicos|menu|inicio)[.!]?$/u.test(value);
  }

  private isGreeting(value: string) {
    return /^(?:oi+|ola+|opa|ei|e ai|bom dia|boa tarde|boa noite|hello|hey)(?:[,!?.\s]*(?:tudo bem|como vai))?[,!?.\s]*$/u.test(
      value,
    );
  }

  private requestsReschedule(value: string) {
    return (
      /(?:^|\s)(?:remarcar|reagendar)(?:\s|$)/.test(value) ||
      value.includes('mudar horario') ||
      value.includes('trocar horario') ||
      value.includes('novo horario') ||
      value.includes('agendar novamente')
    );
  }

  private requestsAppointmentCancellation(value: string) {
    return (
      /^(?:cancelar|cancele|cancelamento)[.!]?$/u.test(value) ||
      value.includes('cancelar a reuniao') ||
      value.includes('cancelar minha reuniao') ||
      value.includes('cancelar o agendamento') ||
      value.includes('cancelar meu agendamento')
    );
  }

  private isPostAppointmentQuestion(text: string, normalized: string) {
    return (
      text.includes('?') ||
      normalized.includes('duvida') ||
      /^(?:qual|quais|como|quando|onde|quem|porque|por que|posso|pode|devo|preciso|gostaria)\b/u.test(
        normalized,
      )
    );
  }

  private isProfessionalQuestion(text: string, normalized: string) {
    const professionalTerms = [
      'cnae',
      'regime tributario',
      'simples nacional',
      'lucro presumido',
      'lucro real',
      'pro labore',
      'distribuicao de lucros',
      'viabilidade do endereco',
      'viabilidade de endereco',
      'estrutura societaria',
      'tipo societario',
      'imposto',
      'tributacao',
    ];
    const containsTerm = professionalTerms.some((term) =>
      normalized.includes(term),
    );
    return (
      containsTerm &&
      (text.includes('?') ||
        /^(qual|como|posso|devo|seria|quanto|preciso|cnae|regime)\b/.test(
          normalized,
        ))
    );
  }
}

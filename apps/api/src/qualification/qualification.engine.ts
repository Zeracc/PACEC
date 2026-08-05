import { randomUUID } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import type { ChoiceOption } from '@pacec/contracts';
import {
  type Prisma,
  type Repositories,
  withTransaction,
} from '@pacec/database';

import { AppointmentSchedulingService } from '../appointments/appointment-scheduling.service.js';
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
    if (
      !conversation ||
      ['PAUSED', 'WAITING_HUMAN', 'MEETING_SCHEDULED', 'CLOSED'].includes(
        conversation.automationState,
      ) ||
      conversation.contact.optedOutAt
    ) {
      return;
    }

    if (conversation.automationState === 'NEW') {
      const services = await repositories.services.listActive(scope);
      if (!services.length) {
        return this.transferToHuman(repositories, input, 'NO_ACTIVE_SERVICE');
      }
      await repositories.conversations.transitionAutomation(
        scope,
        conversation.id,
        'AWAITING_SERVICE',
        { reason: 'FLOW_STARTED', resetFailureCount: true },
      );
      await this.enqueueReply(repositories, input, {
        kind: 'choice',
        body: await this.templates.render(
          input.organizationId,
          'welcome',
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
      });
      return;
    }

    if (conversation.automationState === 'AWAITING_SERVICE') {
      const services = await repositories.services.listActive(scope);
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
        reason: unavailable ? 'MEETING_SLOT_UNAVAILABLE' : 'MEETING_REQUIRED',
        resetFailureCount: true,
      },
    );
    await this.enqueueReply(repositories, input, {
      kind: 'choice',
      body: await this.templates.render(
        input.organizationId,
        unavailable ? 'meeting_slot_unavailable' : 'meeting_slots',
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
    const appointment = await this.scheduling.book(repositories, {
      organizationId: input.organizationId,
      leadId: lead.id,
      conversationId: conversation.id,
      contactId: lead.contactId,
      service: lead.service,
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
      );
    }

    const scope = { organizationId: input.organizationId };
    await repositories.conversations.setAutomationContext(
      scope,
      conversation.id,
      {
        ...context,
        offeredMeetingSlots: [],
        appointmentId: appointment.id,
      },
    );
    await repositories.conversations.transitionAutomation(
      scope,
      conversation.id,
      'MEETING_SCHEDULED',
      { reason: 'MEETING_SCHEDULED', resetFailureCount: true },
    );
    await repositories.leads.update(scope, lead.id, {
      automationActive: false,
      nextActionAt: appointment.startsAt,
    });
    await repositories.leads.recordHistory(scope, lead.id, {
      action: 'APPOINTMENT_SCHEDULED',
      after: {
        appointmentId: appointment.id,
        startsAt: appointment.startsAt.toISOString(),
        source: 'WHATSAPP',
      },
    });
    await repositories.outbox.enqueue(scope, {
      type: 'DOMAIN_EVENT',
      payload: {
        eventName: 'AppointmentScheduled',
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
    const recipients =
      await repositories.users.listNotificationRecipients(scope);
    await repositories.notifications.createMany(scope, {
      userIds: recipients.map((recipient) => recipient.id),
      type: 'APPOINTMENT_SCHEDULED',
      entityType: 'Appointment',
      entityId: appointment.id,
      title: `Nova reunião: ${this.scheduling.formatSlot(
        appointment.startsAt,
        appointment.timezone,
      )}.`,
    });
    await this.enqueueReply(
      repositories,
      input,
      await this.templates.render(
        input.organizationId,
        'meeting_scheduled',
        {
          date: this.scheduling.formatSlot(
            appointment.startsAt,
            appointment.timezone,
          ),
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
    const eligibleStages = Array.isArray(sequence?.eligibleStages)
      ? sequence.eligibleStages.filter(
          (value): value is string => typeof value === 'string',
        )
      : [];
    if (
      !sequence?.steps.length ||
      (eligibleStages.length && !eligibleStages.includes(lead.pipelineStageId))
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
    for (const reminder of [
      { hoursBefore: 24, label: 'amanhã' },
      { hoursBefore: 2, label: 'em cerca de 2 horas' },
    ]) {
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
      await this.templates.render(
        input.organizationId,
        'opt_out',
        {},
        repositories,
      ),
    );
  }

  private async enqueueReply(
    repositories: Repositories,
    input: InboundQualificationInput,
    reply: OutboundReply,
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
      },
    });
  }

  private parseStep(
    state: string,
    text: string,
    selectionId?: string,
  ): StepResult | null {
    const normalized = this.normalize(text);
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
    return requiresMeeting
      ? configured.filter((field) => field !== 'deadline')
      : configured;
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

import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { panelReplyDelivery } from '@pacec/judicial-store';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import {
  type AppointmentStatus,
  createRepositories,
  getPrismaClient,
  type Prisma,
  type Repositories,
  withTransaction,
} from '@pacec/juridico-database';

import { AppointmentSchedulingService } from './appointment-scheduling.service.js';

const appointmentStatuses: AppointmentStatus[] = [
  'SCHEDULED',
  'COMPLETED',
  'CANCELED',
  'NO_SHOW',
];

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly scheduling: AppointmentSchedulingService = new AppointmentSchedulingService(),
  ) {}

  list(
    user: AuthenticatedUser,
    query: Record<string, string | undefined>,
  ): unknown {
    const from = this.date(
      query.from,
      new Date(Date.now() - 7 * 24 * 60 * 60_000),
    );
    const to = this.date(
      query.to,
      new Date(Date.now() + 60 * 24 * 60 * 60_000),
    );
    if (to <= from) throw new BadRequestException('Invalid date range.');
    const status =
      query.status &&
      appointmentStatuses.includes(query.status as AppointmentStatus)
        ? (query.status as AppointmentStatus)
        : undefined;
    return createRepositories(getPrismaClient()).appointments.list(
      { organizationId: user.organizationId },
      { from, to, status },
    );
  }

  async create(
    user: AuthenticatedUser,
    input: {
      leadId?: string;
      conversationId?: string;
      startsAt?: string;
      assignedUserId?: string;
    },
  ) {
    if (!input.leadId || !input.startsAt) {
      throw new BadRequestException('Lead and start time are required.');
    }
    const startsAt = this.date(input.startsAt);
    return withTransaction(async (repositories, transaction) => {
      const scope = { organizationId: user.organizationId };
      const lead = await repositories.leads.findDetails(scope, input.leadId!);
      if (!lead?.service) {
        throw new NotFoundException('Lead or service not found.');
      }
      const conversation =
        lead.conversations.find(
          (candidate) => candidate.id === input.conversationId,
        ) ?? lead.conversations[0];
      if (!conversation) {
        throw new BadRequestException('Lead has no conversation.');
      }
      if (
        input.assignedUserId &&
        !(await repositories.users.findActiveById(scope, input.assignedUserId))
      ) {
        throw new NotFoundException('Assigned user not found.');
      }
      const appointment = await this.scheduling.book(repositories, {
        organizationId: user.organizationId,
        leadId: lead.id,
        conversationId: conversation.id,
        contactId: lead.contactId,
        service: lead.service,
        assignedUserId: input.assignedUserId,
        startsAt,
        source: 'PANEL',
      });
      if (!appointment) {
        throw new BadRequestException(
          'The selected time is no longer available.',
        );
      }
      await repositories.leads.recordHistory(scope, lead.id, {
        userId: user.id,
        action: 'APPOINTMENT_SCHEDULED',
        after: {
          appointmentId: appointment.id,
          startsAt: appointment.startsAt.toISOString(),
          source: 'PANEL',
        },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Appointment',
        entityId: appointment.id,
        action: 'APPOINTMENT_SCHEDULED',
        after: { startsAt: appointment.startsAt.toISOString() },
      });
      await repositories.leads.update(scope, lead.id, {
        automationActive: false,
        nextActionAt: appointment.startsAt,
      });
      await this.movePipelineStage(
        repositories,
        user.organizationId,
        lead.id,
        'Reunião agendada',
      );
      await repositories.conversations.transitionAutomation(
        scope,
        conversation.id,
        'MEETING_SCHEDULED',
        { reason: 'MEETING_SCHEDULED_FROM_PANEL', userId: user.id },
      );
      const detailedAppointment = await repositories.appointments.findById(
        scope,
        appointment.id,
      );
      if (detailedAppointment) {
        await this.enqueueConfirmation(
          repositories,
          transaction,
          user.id,
          detailedAppointment,
          appointment,
          'scheduled',
        );
      }
      return appointment;
    });
  }

  async cancel(user: AuthenticatedUser, id: string, reason?: string) {
    return withTransaction(async (repositories, transaction) => {
      const scope = { organizationId: user.organizationId };
      const appointment = await repositories.appointments.findById(scope, id);
      if (!appointment) throw new NotFoundException('Appointment not found.');
      const cancellationReason = reason?.trim();
      const result = await this.scheduling.cancel(repositories, {
        organizationId: user.organizationId,
        appointmentId: id,
        externalCalendarEventId: appointment.externalCalendarEventId,
        reason: cancellationReason,
      });
      if (!result.count) {
        throw new BadRequestException(
          'Only scheduled appointments can cancel.',
        );
      }
      await repositories.leads.update(scope, appointment.leadId, {
        automationActive: true,
        nextActionAt: null,
      });
      await this.movePipelineStage(
        repositories,
        user.organizationId,
        appointment.leadId,
        'Aguardando agendamento',
      );
      await repositories.conversations.transitionAutomation(
        scope,
        appointment.conversationId,
        'MEETING_CANCELED',
        { reason: 'APPOINTMENT_CANCELED', userId: user.id },
      );
      await repositories.leads.recordHistory(scope, appointment.leadId, {
        userId: user.id,
        action: 'APPOINTMENT_CANCELED',
        before: { startsAt: appointment.startsAt.toISOString() },
        after: { reason: cancellationReason },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Appointment',
        entityId: id,
        action: 'APPOINTMENT_CANCELED',
        after: { reason: cancellationReason },
      });
      // Marcar e remarcar avisavam o cliente; cancelar, não. Quem não é
      // avisado aparece para uma reunião que não existe mais (achado 6 da
      // homologação). Concluir segue sem aviso: não há nada a informar.
      await this.enqueueConfirmation(
        repositories,
        transaction,
        user.id,
        appointment,
        appointment,
        'canceled',
      );
      return { canceled: true };
    });
  }

  async complete(
    user: AuthenticatedUser,
    id: string,
    input: {
      status?: 'COMPLETED' | 'NO_SHOW';
      summary?: string;
      questionsOrDecisions?: string;
      definedService?: string;
      responsible?: string;
      commercialNotes?: string;
    },
  ) {
    const status = input.status;
    if (!status || !['COMPLETED', 'NO_SHOW'].includes(status)) {
      throw new BadRequestException('Invalid appointment outcome.');
    }
    const meetingNotes = this.formatMeetingOutcomeNotes(input);
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const appointment = await repositories.appointments.findById(scope, id);
      if (!appointment) throw new NotFoundException('Appointment not found.');
      const result = await repositories.appointments.complete(
        scope,
        id,
        status,
      );
      if (!result.count) {
        throw new BadRequestException(
          'Only scheduled appointments can be completed.',
        );
      }
      await repositories.leads.update(scope, appointment.leadId, {
        nextActionAt: null,
      });
      await repositories.conversations.requestHuman(
        scope,
        appointment.conversationId,
        status === 'COMPLETED' ? 'MEETING_COMPLETED' : 'APPOINTMENT_NO_SHOW',
        user.id,
      );
      await repositories.leads.recordHistory(scope, appointment.leadId, {
        userId: user.id,
        action: status === 'COMPLETED' ? 'APPOINTMENT_COMPLETED' : 'NO_SHOW',
        after: meetingNotes ? { meetingNotes } : undefined,
      });
      if (status === 'COMPLETED') {
        if (meetingNotes) {
          await repositories.conversations.addNote(scope, {
            conversationId: appointment.conversationId,
            leadId: appointment.leadId,
            authorId: user.id,
            content: meetingNotes,
          });
        }
        await this.movePipelineStage(
          repositories,
          user.organizationId,
          appointment.leadId,
          'Reunião realizada',
        );
      }
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Appointment',
        entityId: id,
        action: status === 'COMPLETED' ? 'APPOINTMENT_COMPLETED' : 'NO_SHOW',
        after: meetingNotes ? { meetingNotes } : undefined,
      });
      return { status };
    });
  }

  async markLost(user: AuthenticatedUser, id: string, reason?: string) {
    const lostReason = reason?.trim();
    if (!lostReason) {
      throw new BadRequestException('Lost reason is required.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const appointment = await repositories.appointments.findById(scope, id);
      if (!appointment) throw new NotFoundException('Appointment not found.');
      if (appointment.status !== 'SCHEDULED') {
        throw new BadRequestException(
          'Only scheduled appointments can mark the lead as lost.',
        );
      }
      await this.scheduling.cancel(repositories, {
        organizationId: user.organizationId,
        appointmentId: appointment.id,
        externalCalendarEventId: appointment.externalCalendarEventId,
        reason: `Lead perdido: ${lostReason}`,
      });
      const now = new Date();
      await repositories.leads.update(scope, appointment.leadId, {
        status: 'LOST',
        automationActive: false,
        lostAt: now,
        lostReason,
        nextActionAt: null,
      });
      await repositories.conversations.requestHuman(
        scope,
        appointment.conversationId,
        'LEAD_LOST_AFTER_APPOINTMENT',
        user.id,
      );
      await this.movePipelineStage(
        repositories,
        user.organizationId,
        appointment.leadId,
        'Perdido',
      );
      await repositories.leads.recordHistory(scope, appointment.leadId, {
        userId: user.id,
        action: 'LEAD_LOST',
        before: { status: appointment.lead.status },
        after: { status: 'LOST', lostReason, appointmentId: appointment.id },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Appointment',
        entityId: appointment.id,
        action: 'LEAD_LOST_AFTER_APPOINTMENT',
        after: { leadId: appointment.leadId, lostReason },
      });
      return { status: 'LOST' as const };
    });
  }

  async assign(user: AuthenticatedUser, id: string, assignedUserId?: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      if (
        assignedUserId &&
        !(await repositories.users.findActiveById(scope, assignedUserId))
      ) {
        throw new NotFoundException('Assigned user not found.');
      }
      const result = await repositories.appointments.assign(
        scope,
        id,
        assignedUserId ?? null,
      );
      if (!result.count) throw new NotFoundException('Appointment not found.');
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Appointment',
        entityId: id,
        action: 'APPOINTMENT_ASSIGNED',
        after: { assignedUserId: assignedUserId ?? null },
      });
      return { assignedUserId: assignedUserId ?? null };
    });
  }

  /**
   * Horários livres para remarcar esta reunião, do mesmo serviço e do mesmo
   * expediente que o WhatsApp oferece — é o `availableSlots` que já existia,
   * agora exposto ao painel. O horário atual não aparece na lista porque
   * conta como ocupado; para movê-la para fora do expediente a tela tem o
   * campo de data e hora, validado no servidor como qualquer outro.
   */
  async slots(user: AuthenticatedUser, id: string) {
    const scope = { organizationId: user.organizationId };
    const repositories = createRepositories(getPrismaClient());
    const appointment = await repositories.appointments.findById(scope, id);
    if (!appointment) throw new NotFoundException('Appointment not found.');
    if (!appointment.service) return [];
    const slots = await this.scheduling.availableSlots(
      repositories,
      user.organizationId,
      appointment.service,
      new Date(),
      12,
    );
    return slots.map((slot) => ({
      startsAt: slot.startsAt.toISOString(),
      title: slot.title,
      description: slot.description,
    }));
  }

  async reschedule(
    user: AuthenticatedUser,
    id: string,
    startsAtValue?: string,
  ) {
    const startsAt = this.date(startsAtValue);
    return withTransaction(async (repositories, transaction) => {
      const scope = { organizationId: user.organizationId };
      const appointment = await repositories.appointments.findById(scope, id);
      if (!appointment) throw new NotFoundException('Appointment not found.');
      if (appointment.status !== 'SCHEDULED') {
        throw new BadRequestException(
          'Only scheduled appointments can be rescheduled.',
        );
      }
      const updated = await this.scheduling.reschedule(repositories, {
        organizationId: user.organizationId,
        appointmentId: id,
        startsAt,
        service: appointment.service,
        externalCalendarEventId: appointment.externalCalendarEventId,
      });
      if (!updated) {
        throw new BadRequestException(
          'The selected time is outside availability or already reserved.',
        );
      }
      await repositories.leads.update(scope, appointment.leadId, {
        nextActionAt: updated.startsAt,
      });
      await repositories.leads.recordHistory(scope, appointment.leadId, {
        userId: user.id,
        action: 'APPOINTMENT_RESCHEDULED',
        before: { startsAt: appointment.startsAt.toISOString() },
        after: { startsAt: updated.startsAt.toISOString() },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Appointment',
        entityId: id,
        action: 'APPOINTMENT_RESCHEDULED',
        before: { startsAt: appointment.startsAt.toISOString() },
        after: { startsAt: updated.startsAt.toISOString() },
      });
      await this.enqueueConfirmation(
        repositories,
        transaction,
        user.id,
        appointment,
        updated,
        'rescheduled',
      );
      return updated;
    });
  }

  private async enqueueConfirmation(
    repositories: Repositories,
    transaction: Prisma.TransactionClient,
    userId: string,
    previous: {
      organizationId: string;
      conversationId: string;
      contact: { phone: string };
      conversation: {
        whatsappInstance: {
          id: string;
          provider: string;
          externalInstanceId: string;
        } | null;
      };
    },
    appointment: {
      startsAt: Date;
      timezone: string;
      meetingUrl: string | null;
      meetingLocation: string | null;
    },
    kind: 'scheduled' | 'rescheduled' | 'canceled',
  ) {
    if (!previous?.conversation.whatsappInstance) return;
    const scope = { organizationId: previous.organizationId };
    const details = appointment.meetingUrl ?? appointment.meetingLocation;
    const quando = this.scheduling.formatSlot(
      appointment.startsAt,
      appointment.timezone,
    );
    // O texto anterior mandava responder REMARCAR ou CANCELAR; nenhuma das
    // duas palavras existe no interpretador de comandos do WhatsApp
    // (`parseJudicialCommand`), então o cliente recebia o menu de volta.
    // Achado 8 da homologação: prometer comando que não existe é pior do que
    // não oferecer nenhum.
    const ajuda =
      'Se precisar remarcar ou cancelar, responda por aqui que a equipe do escritório ajuda.';
    const text =
      kind === 'canceled'
        ? `Sua reunião de ${quando} foi cancelada. Se quiser marcar outro horário, responda por aqui que a equipe do escritório ajuda.`
        : `Sua reunião ${
            kind === 'scheduled' ? 'está agendada' : 'foi reagendada'
          } para ${quando}.${details ? ` Acesso/local: ${details}.` : ''} ${ajuda} Se tiver alguma dúvida sobre o encontro, descreva-a aqui; ela será registrada para o especialista.`;
    const clientMessageId = randomUUID();
    const message = await repositories.messages.create(scope, {
      conversationId: previous.conversationId,
      whatsappInstanceId: previous.conversation.whatsappInstance.id,
      clientMessageId,
      direction: 'OUTBOUND',
      type: 'TEXT',
      status: 'QUEUED',
      content: text,
    });
    // Mesma fila das respostas do painel e do robô: a outbox do Contábil não
    // é consumida no Jurídico, então esta confirmação nunca saía (entrega 021,
    // mesmo defeito da entrega 019).
    const entrega = panelReplyDelivery({
      organizationId: previous.organizationId,
      instanceExternalId:
        previous.conversation.whatsappInstance.externalInstanceId,
      phone: previous.contact.phone,
      text,
      crmMessageId: message.id,
      approvedByUserId: userId,
    });
    await transaction.$executeRawUnsafe(entrega.sql, ...entrega.values);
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

  private date(value: string | undefined, fallback?: Date) {
    if (!value) {
      if (fallback) return fallback;
      throw new BadRequestException('Invalid date.');
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Invalid date.');
    }
    return date;
  }

  private formatMeetingOutcomeNotes(input: {
    summary?: string;
    questionsOrDecisions?: string;
    definedService?: string;
    responsible?: string;
    commercialNotes?: string;
  }) {
    const entries = [
      ['Resumo da reunião', input.summary],
      ['Dúvidas ou decisões', input.questionsOrDecisions],
      ['Serviço definido', input.definedService],
      ['Responsável', input.responsible],
      ['Observações comerciais', input.commercialNotes],
    ]
      .map(([label, value]) => [label, value?.trim()] as const)
      .filter((entry): entry is readonly [string, string] => Boolean(entry[1]));
    if (!entries.length) return undefined;
    const content = entries
      .map(([label, value]) => `${label}: ${value}`)
      .join('\n');
    if (content.length > 2_000) {
      throw new BadRequestException('Meeting notes are too long.');
    }
    return `Resultado da reunião\n${content}`;
  }
}
import { randomUUID } from 'node:crypto';

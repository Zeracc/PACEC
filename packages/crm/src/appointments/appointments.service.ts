import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import {
  type AppointmentStatus,
  createRepositories,
  getPrismaClient,
  type Repositories,
  withTransaction,
} from '@pacec/juridico-database';

import { followUpRules, scheduleAfter } from '../followups/rules.js';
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
    return withTransaction(async (repositories) => {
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
      await this.scheduleReminders(
        repositories,
        user.organizationId,
        lead.id,
        conversation.id,
        appointment.id,
        appointment.startsAt,
        appointment.timezone,
      );
      const detailedAppointment = await repositories.appointments.findById(
        scope,
        appointment.id,
      );
      if (detailedAppointment) {
        await this.enqueueConfirmation(
          repositories,
          detailedAppointment,
          appointment,
          'scheduled',
        );
      }
      return appointment;
    });
  }

  async cancel(user: AuthenticatedUser, id: string, reason?: string) {
    return withTransaction(async (repositories) => {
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
      await repositories.followUps.cancelPendingForAppointment(
        scope,
        appointment.id,
        'APPOINTMENT_CANCELED',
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
      await repositories.followUps.cancelPendingForAppointment(
        scope,
        appointment.id,
        status === 'COMPLETED'
          ? 'APPOINTMENT_COMPLETED'
          : 'APPOINTMENT_NO_SHOW',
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
      if (status === 'NO_SHOW') {
        await repositories.followUps.schedule(scope, {
          leadId: appointment.leadId,
          conversationId: appointment.conversationId,
          appointmentId: appointment.id,
          purpose: followUpRules.appointmentNoShow.purpose,
          deduplicationKey: `appointment:${appointment.id}:no-show`,
          scheduledAt: scheduleAfter(
            followUpRules.appointmentNoShow.delayMinutes,
          ),
          content: followUpRules.appointmentNoShow.content,
        });
      }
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
      await repositories.followUps.cancelPendingForLead(
        scope,
        appointment.leadId,
        'LEAD_LOST',
      );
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
      await repositories.outbox.enqueue(scope, {
        type: 'DOMAIN_EVENT',
        payload: {
          eventName: 'LeadLost',
          aggregateType: 'Lead',
          aggregateId: appointment.leadId,
          organizationId: user.organizationId,
          occurredAt: now.toISOString(),
        },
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

  async reschedule(
    user: AuthenticatedUser,
    id: string,
    startsAtValue?: string,
  ) {
    const startsAt = this.date(startsAtValue);
    return withTransaction(async (repositories) => {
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
      await repositories.followUps.cancelPendingForAppointment(
        scope,
        id,
        'APPOINTMENT_RESCHEDULED',
      );
      await this.scheduleReminders(
        repositories,
        user.organizationId,
        appointment.leadId,
        appointment.conversationId,
        id,
        updated.startsAt,
        updated.timezone,
      );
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
        appointment,
        updated,
        'rescheduled',
      );
      return updated;
    });
  }

  private async scheduleReminders(
    repositories: Repositories,
    organizationId: string,
    leadId: string,
    conversationId: string,
    appointmentId: string,
    startsAt: Date,
    timezone: string,
  ) {
    const formatted = this.scheduling.formatSlot(startsAt, timezone);
    for (const { hoursBefore } of followUpRules.appointmentReminders) {
      const scheduledAt = new Date(
        startsAt.getTime() - hoursBefore * 60 * 60_000,
      );
      if (scheduledAt <= new Date()) continue;
      await repositories.followUps.schedule(
        { organizationId },
        {
          leadId,
          conversationId,
          appointmentId,
          purpose: 'APPOINTMENT_REMINDER',
          deduplicationKey: `appointment:${appointmentId}:${hoursBefore}h:${startsAt.toISOString()}`,
          scheduledAt,
          content: `Lembrete: sua reunião está marcada para ${formatted}.`,
        },
      );
    }
  }

  private async enqueueConfirmation(
    repositories: Repositories,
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
    kind: 'scheduled' | 'rescheduled',
  ) {
    if (!previous?.conversation.whatsappInstance) return;
    const scope = { organizationId: previous.organizationId };
    const details = appointment.meetingUrl ?? appointment.meetingLocation;
    const text = `Sua reunião ${
      kind === 'scheduled' ? 'está agendada' : 'foi reagendada'
    } para ${this.scheduling.formatSlot(
      appointment.startsAt,
      appointment.timezone,
    )}.${details ? ` Acesso/local: ${details}.` : ''} Caso queira remarcar ou cancelar, responda REMARCAR ou CANCELAR. Se tiver alguma dúvida sobre o encontro, descreva-a aqui; ela será registrada para o especialista.`;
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
    await repositories.outbox.enqueue(scope, {
      type: 'WHATSAPP_SEND',
      conversationId: previous.conversationId,
      messageId: message.id,
      payload: {
        organizationId: previous.organizationId,
        messageId: message.id,
        clientMessageId,
        recipientPhone: previous.contact.phone,
        content: { kind: 'text', text },
        provider: previous.conversation.whatsappInstance.provider,
        externalInstanceId:
          previous.conversation.whatsappInstance.externalInstanceId,
      },
    });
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

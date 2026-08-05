import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type AppointmentStatus,
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';

import type { AuthenticatedUser } from '../auth/types.js';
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

  list(user: AuthenticatedUser, query: Record<string, string | undefined>) {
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
      return appointment;
    });
  }

  async cancel(user: AuthenticatedUser, id: string, reason?: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const appointment = await repositories.appointments.findById(scope, id);
      if (!appointment) throw new NotFoundException('Appointment not found.');
      const result = await repositories.appointments.cancel(
        scope,
        id,
        reason?.trim(),
      );
      if (!result.count) {
        throw new BadRequestException(
          'Only scheduled appointments can cancel.',
        );
      }
      await repositories.leads.update(scope, appointment.leadId, {
        automationActive: false,
        nextActionAt: null,
      });
      await repositories.conversations.requestHuman(
        scope,
        appointment.conversationId,
        'APPOINTMENT_CANCELED',
        user.id,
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
        after: { reason: reason?.trim() },
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Appointment',
        entityId: id,
        action: 'APPOINTMENT_CANCELED',
        after: { reason: reason?.trim() },
      });
      return { canceled: true };
    });
  }

  async complete(
    user: AuthenticatedUser,
    id: string,
    status?: 'COMPLETED' | 'NO_SHOW',
  ) {
    if (!status || !['COMPLETED', 'NO_SHOW'].includes(status)) {
      throw new BadRequestException('Invalid appointment outcome.');
    }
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
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'Appointment',
        entityId: id,
        action: status === 'COMPLETED' ? 'APPOINTMENT_COMPLETED' : 'NO_SHOW',
      });
      return { status };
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
}

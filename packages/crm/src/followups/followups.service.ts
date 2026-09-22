import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '@pacec/juridico-auth';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/juridico-database';

@Injectable()
export class FollowUpsService {
  list(
    user: AuthenticatedUser,
    query: Record<string, string | undefined>,
  ): unknown {
    const acceptedStatuses = [
      'PENDING',
      'PROCESSING',
      'QUEUED',
      'SENT',
      'CANCELED',
      'FAILED',
    ];
    return createRepositories(getPrismaClient()).followUps.list(
      { organizationId: user.organizationId },
      {
        status: acceptedStatuses.includes(query.status ?? '')
          ? (query.status as
              | 'PENDING'
              | 'PROCESSING'
              | 'QUEUED'
              | 'SENT'
              | 'CANCELED'
              | 'FAILED')
          : undefined,
        leadId: query.leadId,
        conversationId: query.conversationId,
      },
    );
  }

  listSequences(user: AuthenticatedUser): unknown {
    return createRepositories(getPrismaClient()).followUpSequences.list({
      organizationId: user.organizationId,
    });
  }

  async createSequence(
    user: AuthenticatedUser,
    input: {
      name?: string;
      isActive?: boolean;
      eligibleStages?: string[];
      steps?: Array<{
        position?: number;
        delayMinutes?: number;
        templateCode?: string;
      }>;
    },
  ) {
    const name = input.name?.trim();
    const steps = (input.steps ?? []).map((step, index) => ({
      position: step.position ?? index + 1,
      delayMinutes: step.delayMinutes ?? -1,
      templateCode: step.templateCode?.trim() ?? '',
    }));
    if (
      !name ||
      !steps.length ||
      steps.some(
        (step) =>
          step.position < 1 ||
          step.delayMinutes < 0 ||
          !step.templateCode ||
          !/^[a-z0-9_]+$/.test(step.templateCode),
      ) ||
      new Set(steps.map((step) => step.position)).size !== steps.length
    ) {
      throw new BadRequestException('Invalid follow-up sequence.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const sequence = await repositories.followUpSequences.create(scope, {
        name,
        isActive: input.isActive,
        eligibleStages: input.eligibleStages ?? [],
        steps,
      });
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'FollowUpSequence',
        entityId: sequence.id,
        action: 'FOLLOW_UP_SEQUENCE_CREATED',
        after: {
          name,
          isActive: sequence.isActive,
          steps: steps.length,
        },
      });
      return sequence;
    });
  }

  async schedule(
    user: AuthenticatedUser,
    conversationId: string,
    input: { sequenceId?: string; scheduledAt?: string },
  ) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const conversation = await repositories.conversations.findByIdWithDetails(
        scope,
        conversationId,
      );
      if (!conversation) throw new NotFoundException('Conversation not found.');
      if (conversation.contact.optedOutAt) {
        throw new BadRequestException('Contact opted out of messages.');
      }
      const sequence = input.sequenceId
        ? await repositories.followUpSequences.findById(scope, input.sequenceId)
        : await repositories.followUpSequences.findActive(scope);
      if (!sequence?.steps.length) {
        throw new BadRequestException('No active follow-up sequence found.');
      }
      const firstStep = sequence.steps[0];
      if (!firstStep) {
        throw new BadRequestException('Follow-up sequence has no steps.');
      }
      const requestedDate = input.scheduledAt
        ? new Date(input.scheduledAt)
        : new Date(Date.now() + firstStep.delayMinutes * 60_000);
      if (Number.isNaN(requestedDate.getTime())) {
        throw new BadRequestException('Invalid scheduled date.');
      }
      const followUp = await repositories.followUps.schedule(scope, {
        conversationId,
        leadId: conversation.leadId ?? undefined,
        assignedUserId: conversation.assignedUserId ?? undefined,
        sequenceId: sequence.id,
        stepPosition: firstStep.position,
        scheduledAt: requestedDate,
      });
      if (conversation.leadId) {
        await repositories.leads.update(scope, conversation.leadId, {
          nextActionAt: requestedDate,
        });
      }
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'FollowUp',
        entityId: followUp.id,
        action: 'FOLLOW_UP_SCHEDULED',
        after: {
          conversationId,
          sequenceId: sequence.id,
          scheduledAt: requestedDate.toISOString(),
        },
      });
      return followUp;
    });
  }

  async cancel(user: AuthenticatedUser, id: string, reason?: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: user.organizationId };
      const result = await repositories.followUps.cancelById(
        scope,
        id,
        reason?.trim() || 'MANUAL_CANCELLATION',
      );
      if (!result.count)
        throw new NotFoundException('Pending follow-up not found.');
      await repositories.auditLogs.record(scope, {
        userId: user.id,
        entityType: 'FollowUp',
        entityId: id,
        action: 'FOLLOW_UP_CANCELED',
        after: { reason: reason?.trim() || 'MANUAL_CANCELLATION' },
      });
      return { canceled: true };
    });
  }
}

import { randomUUID } from 'node:crypto';

import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { logger } from '@pacec/logger';

export class FollowUpProcessor {
  private running = false;

  constructor(private readonly workerId = `followup-${randomUUID()}`) {}

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const followUp = await withTransaction((repositories) =>
          repositories.followUps.claimNextDue(this.workerId),
        );
        if (!followUp) return;
        await this.process(followUp);
      }
    } finally {
      this.running = false;
    }
  }

  private async process(followUp: {
    id: string;
    organizationId: string;
    leadId: string | null;
    conversationId: string | null;
    sequenceId: string | null;
    stepPosition: number | null;
    content: string | null;
    attempts: number;
    maxAttempts: number;
  }) {
    const scope = { organizationId: followUp.organizationId };
    try {
      await withTransaction(async (repositories) => {
        if (!followUp.conversationId) {
          await repositories.followUps.cancelById(
            scope,
            followUp.id,
            'CONVERSATION_NOT_AVAILABLE',
          );
          return;
        }
        const conversation =
          await repositories.conversations.findByIdWithDetails(
            scope,
            followUp.conversationId,
          );
        const ineligibleReason = this.ineligibleReason(conversation);
        if (ineligibleReason) {
          await repositories.followUps.cancelById(
            scope,
            followUp.id,
            ineligibleReason,
          );
          return;
        }
        if (!conversation?.whatsappInstance) {
          throw new Error('WhatsApp instance is unavailable.');
        }

        const sequence = followUp.sequenceId
          ? await repositories.followUpSequences.findById(
              scope,
              followUp.sequenceId,
            )
          : null;
        const currentStep = sequence?.steps.find(
          (step) => step.position === followUp.stepPosition,
        );
        const template = currentStep
          ? await repositories.templates.findCurrent(
              scope,
              currentStep.templateCode,
            )
          : null;
        const text = followUp.content?.trim() || template?.content?.trim();
        if (!text) throw new Error('Follow-up has no deliverable content.');

        const message = await repositories.messages.create(scope, {
          conversationId: conversation.id,
          whatsappInstanceId: conversation.whatsappInstance.id,
          clientMessageId: randomUUID(),
          direction: 'OUTBOUND',
          type: 'TEXT',
          status: 'QUEUED',
          content: text,
        });
        await repositories.outbox.enqueue(scope, {
          type: 'WHATSAPP_SEND_TEXT',
          conversationId: conversation.id,
          messageId: message.id,
          payload: {
            organizationId: followUp.organizationId,
            messageId: message.id,
            clientMessageId: message.clientMessageId,
            recipientPhone: conversation.contact.phone,
            text,
            provider: conversation.whatsappInstance.provider,
            externalInstanceId:
              conversation.whatsappInstance.externalInstanceId,
          },
        });
        await repositories.followUps.markSent(scope, followUp.id);
        await repositories.conversations.updateLastMessage(
          scope,
          conversation.id,
          message.createdAt,
        );

        const nextStep = sequence?.steps.find(
          (step) => step.position > (followUp.stepPosition ?? 0),
        );
        if (nextStep && sequence) {
          const scheduledAt = new Date(
            Date.now() + nextStep.delayMinutes * 60_000,
          );
          await repositories.followUps.schedule(scope, {
            conversationId: conversation.id,
            leadId: conversation.leadId ?? undefined,
            assignedUserId: conversation.assignedUserId ?? undefined,
            sequenceId: sequence.id,
            stepPosition: nextStep.position,
            scheduledAt,
          });
          if (conversation.leadId) {
            await repositories.leads.update(scope, conversation.leadId, {
              nextActionAt: scheduledAt,
            });
          }
        } else if (conversation.leadId) {
          await repositories.leads.update(scope, conversation.leadId, {
            nextActionAt: null,
          });
        }
      });
      logger.info('follow_up.processed', {
        organizationId: followUp.organizationId,
        followUpId: followUp.id,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown follow-up failure.';
      await createRepositories(getPrismaClient()).followUps.markFailedAttempt(
        followUp.id,
        followUp.attempts,
        followUp.maxAttempts,
        message,
      );
      logger.error('follow_up.failed', {
        organizationId: followUp.organizationId,
        followUpId: followUp.id,
        attempts: followUp.attempts,
      });
    }
  }

  private ineligibleReason(
    conversation: Awaited<
      ReturnType<
        ReturnType<
          typeof createRepositories
        >['conversations']['findByIdWithDetails']
      >
    > | null,
  ) {
    if (!conversation) return 'CONVERSATION_NOT_FOUND';
    if (conversation.status === 'CLOSED') return 'CONVERSATION_CLOSED';
    if (conversation.contact.optedOutAt) return 'CONTACT_OPTED_OUT';
    if (['PAUSED', 'CLOSED'].includes(conversation.automationState)) {
      return 'AUTOMATION_INACTIVE';
    }
    if (
      conversation.lead &&
      ['WON', 'LOST'].includes(conversation.lead.status)
    ) {
      return 'LEAD_INACTIVE';
    }
    return null;
  }
}

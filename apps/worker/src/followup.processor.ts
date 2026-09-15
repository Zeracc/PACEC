import { createHash, randomBytes, randomUUID } from 'node:crypto';

import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { logger } from '@pacec/logger';
import { BusinessCalendar } from '@pacec/scheduling';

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
    purpose: string;
    attempts: number;
    maxAttempts: number;
  }) {
    const scope = { organizationId: followUp.organizationId };
    try {
      await withTransaction(async (repositories) => {
        const organization = await repositories.organizations.findById(
          followUp.organizationId,
        );
        if (!organization) {
          await repositories.followUps.cancelById(
            scope,
            followUp.id,
            'ORGANIZATION_NOT_AVAILABLE',
          );
          return;
        }
        if (
          !organization.postClosingFollowUpsEnabled &&
          [
            'PROPOSAL_PENDING',
            'PAYMENT_PENDING',
            'DOCUMENT_PENDING',
            'DOCUMENT_REJECTED',
            'PROCESS_STALLED',
            'READY_WITHOUT_RESPONSIBLE',
          ].includes(followUp.purpose)
        ) {
          await repositories.followUps.cancelById(
            scope,
            followUp.id,
            'POST_CLOSING_FOLLOW_UPS_DISABLED',
          );
          return;
        }
        if (followUp.purpose !== 'APPOINTMENT_REMINDER') {
          const now = new Date();
          const nextBusinessTime = new BusinessCalendar(
            organization.timezone,
            organization.businessHours,
          ).nextOpen(now);
          if (nextBusinessTime.getTime() > now.getTime() + 1_000) {
            await repositories.followUps.reschedule(
              scope,
              followUp.id,
              nextBusinessTime,
            );
            return;
          }
        }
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
        const ineligibleReason = this.ineligibleReason(
          conversation,
          followUp.purpose,
        );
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
        let text = followUp.content?.trim() || template?.content?.trim();
        if (followUp.purpose === 'ONBOARDING_INCOMPLETE') {
          if (!conversation.leadId) {
            await repositories.followUps.cancelById(
              scope,
              followUp.id,
              'LEAD_NOT_AVAILABLE',
            );
            return;
          }
          const onboarding =
            await repositories.companyOnboardings.findIncompleteByLead(
              scope,
              conversation.leadId,
            );
          if (!onboarding) {
            await repositories.followUps.cancelById(
              scope,
              followUp.id,
              'ONBOARDING_NOT_INCOMPLETE',
            );
            return;
          }
          const token = randomBytes(32).toString('base64url');
          await repositories.companyOnboardings.update(scope, onboarding.id, {
            publicTokenHash: createHash('sha256').update(token).digest('hex'),
            publicTokenExpiresAt: new Date(
              Date.now() +
                Number(process.env.ONBOARDING_TOKEN_TTL_HOURS ?? 168) *
                  60 *
                  60 *
                  1_000,
            ),
          });
          const publicAppUrl =
            process.env.PUBLIC_APP_URL ?? 'http://localhost:3000';
          text = `Seu cadastro ainda não foi concluído. Continue de onde parou pelo link seguro:\n\n${publicAppUrl.replace(/\/$/, '')}/cadastro/${token}`;
          await repositories.companyOnboardings.recordHistory(
            scope,
            onboarding.id,
            {
              actorType: 'SYSTEM',
              action: 'INCOMPLETE_REMINDER_SENT',
            },
          );
        }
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
          type: 'WHATSAPP_SEND',
          conversationId: conversation.id,
          messageId: message.id,
          payload: {
            organizationId: followUp.organizationId,
            messageId: message.id,
            clientMessageId: message.clientMessageId,
            recipientPhone: conversation.contact.phone,
            content: { kind: 'text', text },
            ...(conversation.whatsappInstance.provider === 'META_CLOUD' &&
            template?.metaTemplateName &&
            template.metaTemplateLanguage
              ? {
                  fallbackTemplate: {
                    name: template.metaTemplateName,
                    language: template.metaTemplateLanguage,
                    components: template.metaTemplateComponents ?? [],
                  },
                }
              : {}),
            provider: conversation.whatsappInstance.provider,
            externalInstanceId:
              conversation.whatsappInstance.externalInstanceId,
          },
        });
        await repositories.followUps.markQueued(scope, followUp.id, message.id);
        await repositories.conversations.updateLastMessage(
          scope,
          conversation.id,
          message.createdAt,
        );
      });
      logger.info('follow_up.queued', {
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
    purpose: string,
  ) {
    if (!conversation) return 'CONVERSATION_NOT_FOUND';
    if (conversation.status === 'CLOSED') return 'CONVERSATION_CLOSED';
    if (conversation.contact.optedOutAt) return 'CONTACT_OPTED_OUT';
    if (['PAUSED', 'CLOSED'].includes(conversation.automationState)) {
      return 'AUTOMATION_INACTIVE';
    }
    if (
      purpose === 'LEAD_NURTURE' &&
      conversation.lead &&
      ['WON', 'LOST'].includes(conversation.lead.status)
    ) {
      return 'LEAD_INACTIVE';
    }
    return null;
  }
}

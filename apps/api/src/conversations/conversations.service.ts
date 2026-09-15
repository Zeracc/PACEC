import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  evaluateWhatsAppOutboundPolicy,
  isInsideWhatsAppServiceWindow,
  WHATSAPP_QUALITY_POLICY,
} from '@pacec/contracts';
import {
  createRepositories,
  getPrismaClient,
  type Prisma,
  withTransaction,
} from '@pacec/database';
import { z } from 'zod';

import type { AuthenticatedUser } from '../auth/types.js';

@Injectable()
export class ConversationsService {
  async list(
    user: AuthenticatedUser,
    query: Record<string, string | undefined>,
  ) {
    const repositories = createRepositories(getPrismaClient());
    const scope = { organizationId: user.organizationId };
    const filters = {
      search: query.search?.trim(),
      status: ['OPEN', 'PENDING', 'CLOSED'].includes(query.status ?? '')
        ? (query.status as 'OPEN' | 'PENDING' | 'CLOSED')
        : undefined,
      assignedUserId: query.assignedUserId,
      automationState: query.automationState,
      page: this.integer(query.page, 1),
      pageSize: this.integer(query.pageSize, 30, 100),
    };
    const items = await repositories.conversations.list(scope, filters);
    const total = await repositories.conversations.count(scope, filters);
    return {
      items,
      pagination: {
        page: filters.page,
        pageSize: filters.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / filters.pageSize)),
      },
    };
  }

  async details(
    user: AuthenticatedUser,
    id: string,
    query: Record<string, string | undefined> = {},
  ) {
    const repositories = createRepositories(getPrismaClient());
    const scope = { organizationId: user.organizationId };
    const messagePage = this.integer(query.messagePage, 1);
    const messagePageSize = this.integer(query.messagePageSize, 20, 100);
    const conversation = await repositories.conversations.details(
      scope,
      id,
      messagePage,
      messagePageSize,
    );
    if (!conversation) throw new NotFoundException('Conversation not found.');
    await repositories.conversations.markRead(scope, id);
    const { _count, messages, ...details } = conversation;
    const policy = await repositories.conversations.findOutboundPolicyContext(
      scope,
      id,
    );
    const instance = policy?.whatsappInstance;
    return {
      ...details,
      whatsappInstance: instance
        ? { id: instance.id, provider: instance.provider }
        : null,
      serviceWindowOpen: isInsideWhatsAppServiceWindow(
        policy?.messages[0]?.providerTimestamp,
      ),
      messages: [...messages].reverse(),
      messagePagination: {
        page: messagePage,
        pageSize: messagePageSize,
        total: _count.messages,
        totalPages: Math.max(1, Math.ceil(_count.messages / messagePageSize)),
      },
    };
  }

  async sendMessage(
    currentUser: AuthenticatedUser,
    conversationId: string,
    input: {
      text?: string;
      clientMessageId?: string;
      template?: { name: string; language: string; components?: unknown[] };
    },
  ) {
    const templateResult = z
      .object({
        name: z.string().regex(/^[a-z0-9_]+$/),
        language: z.string().min(2).max(20),
        components: z.array(z.unknown()).optional(),
      })
      .optional()
      .safeParse(input.template);
    if (!templateResult.success)
      throw new BadRequestException('Invalid Meta template.');
    const template = templateResult.data;
    const text = template
      ? `[Template: ${template.name} / ${template.language}]`
      : input.text?.trim();
    if (!text || text.length > 4_096) {
      throw new BadRequestException(
        'Message text must contain 1 to 4096 characters.',
      );
    }
    const clientMessageId = input.clientMessageId?.trim() || randomUUID();

    return withTransaction(async (repositories) => {
      const scope = { organizationId: currentUser.organizationId };
      const existingMessage = await repositories.messages.findByClientMessageId(
        scope,
        clientMessageId,
      );
      if (existingMessage) {
        return {
          id: existingMessage.id,
          clientMessageId,
          status: existingMessage.status,
          createdAt: existingMessage.createdAt,
        };
      }
      const conversation = await repositories.conversations.findByIdWithDetails(
        scope,
        conversationId,
      );
      if (!conversation) throw new NotFoundException('Conversation not found.');
      if (!conversation.whatsappInstance?.isActive) {
        throw new BadRequestException('WhatsApp instance is not active.');
      }
      if (template && conversation.whatsappInstance.provider !== 'META_CLOUD')
        throw new BadRequestException('Templates require Meta Cloud.');
      if (conversation.contact.optedOutAt) {
        throw new BadRequestException('Contact opted out of messages.');
      }
      const policyContext =
        await repositories.conversations.findOutboundPolicyContext(
          scope,
          conversationId,
        );
      if (!policyContext?.whatsappInstance) {
        throw new BadRequestException(
          'WhatsApp policy context is unavailable.',
        );
      }
      const now = new Date();
      const retryAt = policyContext.whatsappInstance.qualityCircuitOpenedAt
        ? new Date(
            policyContext.whatsappInstance.qualityCircuitOpenedAt.getTime() +
              WHATSAPP_QUALITY_POLICY.cooldownMinutes * 60_000,
          )
        : null;
      const latestConsent = policyContext.contact.whatsappConsents[0];
      const outboundPolicy = evaluateWhatsAppOutboundPolicy({
        circuitState: policyContext.whatsappInstance.qualityCircuitState,
        circuitProbeAvailable:
          ['OPEN', 'HALF_OPEN'].includes(
            policyContext.whatsappInstance.qualityCircuitState,
          ) && Boolean(retryAt && retryAt <= now),
        hasActiveConsent:
          latestConsent?.action === 'GRANTED' &&
          latestConsent.occurredAt <= now,
        optedOut: Boolean(policyContext.contact.optedOutAt),
        lastInboundAt: policyContext.messages[0]?.createdAt,
        now,
      });
      if (
        !outboundPolicy.allowed &&
        conversation.whatsappInstance.provider !== 'META_CLOUD'
      ) {
        throw new BadRequestException(outboundPolicy.code);
      }

      const message = await repositories.messages.create(scope, {
        conversationId,
        whatsappInstanceId: conversation.whatsappInstance.id,
        createdByUserId: currentUser.id,
        clientMessageId,
        direction: 'OUTBOUND',
        type: 'TEXT',
        status: 'QUEUED',
        content: text,
      });
      await repositories.outbox.enqueue(scope, {
        type: 'WHATSAPP_SEND',
        conversationId,
        messageId: message.id,
        payload: {
          organizationId: currentUser.organizationId,
          messageId: message.id,
          clientMessageId,
          recipientPhone: conversation.contact.phone,
          content: template
            ? (JSON.parse(
                JSON.stringify({ kind: 'template', ...template }),
              ) as Prisma.InputJsonValue)
            : { kind: 'text', text },
          provider: conversation.whatsappInstance.provider,
          externalInstanceId: conversation.whatsappInstance.externalInstanceId,
        },
      });
      await repositories.conversations.updateLastMessage(
        scope,
        conversationId,
        message.createdAt,
      );
      return {
        id: message.id,
        clientMessageId,
        status: message.status,
        createdAt: message.createdAt,
      };
    });
  }

  async retryDeadLetter(
    currentUser: AuthenticatedUser,
    outboxMessageId: string,
  ) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: currentUser.organizationId };
      const result = await repositories.outbox.requeue(scope, outboxMessageId);
      if (!result.count) throw new NotFoundException('Dead letter not found.');
      await repositories.auditLogs.record(scope, {
        userId: currentUser.id,
        entityType: 'OutboxMessage',
        entityId: outboxMessageId,
        action: 'OUTBOX_REQUEUED',
      });
      return { requeued: true };
    });
  }

  async retryFailedMessage(currentUser: AuthenticatedUser, messageId: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: currentUser.organizationId };
      const result = await repositories.outbox.requeueByMessageId(
        scope,
        messageId,
      );
      if (!result.count) {
        throw new NotFoundException(
          'Failed message is not available for retry.',
        );
      }
      await repositories.messages.markQueuedForRetry(scope, messageId);
      await repositories.auditLogs.record(scope, {
        userId: currentUser.id,
        entityType: 'Message',
        entityId: messageId,
        action: 'MESSAGE_REQUEUED',
      });
      return { requeued: true, status: 'QUEUED' };
    });
  }

  async deleteInboundMessage(
    currentUser: AuthenticatedUser,
    messageId: string,
  ) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: currentUser.organizationId };
      const message = await repositories.messages.findInboundById(
        scope,
        messageId,
      );
      if (!message) {
        throw new NotFoundException('Received message not found.');
      }

      const deleted = await repositories.messages.deleteInbound(
        scope,
        messageId,
      );
      if (!deleted.count) {
        throw new NotFoundException('Received message not found.');
      }
      const latestMessage =
        await repositories.messages.findLatestForConversation(
          scope,
          message.conversationId,
        );
      await repositories.conversations.updateLastMessage(
        scope,
        message.conversationId,
        latestMessage?.createdAt ?? null,
      );
      await repositories.auditLogs.record(scope, {
        userId: currentUser.id,
        entityType: 'Message',
        entityId: messageId,
        action: 'INBOUND_MESSAGE_DELETED',
        before: {
          conversationId: message.conversationId,
          direction: message.direction,
          type: message.type,
          createdAt: message.createdAt.toISOString(),
        },
      });
      return { deleted: true };
    });
  }

  async disqualify(
    currentUser: AuthenticatedUser,
    conversationId: string,
    lostReason?: string,
  ) {
    const reason = lostReason?.trim();
    if (!reason || reason.length > 500) {
      throw new BadRequestException(
        'Lost reason must contain 1 to 500 characters.',
      );
    }

    return withTransaction(async (repositories) => {
      const scope = { organizationId: currentUser.organizationId };
      const conversation = await repositories.conversations.findByIdWithDetails(
        scope,
        conversationId,
      );
      if (!conversation) throw new NotFoundException('Conversation not found.');
      if (conversation.lead?.status === 'WON') {
        throw new BadRequestException('A won lead cannot be disqualified.');
      }

      let lead = conversation.lead;
      let created = false;
      if (!lead) {
        const stage =
          await repositories.pipelines.findDefaultInitialStage(scope);
        if (!stage) {
          throw new BadRequestException(
            'Configure a default pipeline before disqualifying this contact.',
          );
        }
        lead = await repositories.leads.create(scope, {
          contactId: conversation.contactId,
          pipelineStageId: stage.id,
          source: 'WHATSAPP',
        });
        created = true;
        await repositories.conversations.attachLead(
          scope,
          conversationId,
          lead.id,
        );
        await repositories.leads.recordHistory(scope, lead.id, {
          userId: currentUser.id,
          action: 'LEAD_CREATED',
          after: {
            source: 'WHATSAPP',
            qualificationStatus: 'NOT_STARTED',
          },
        });
        await repositories.outbox.enqueue(scope, {
          type: 'DOMAIN_EVENT',
          payload: {
            eventName: 'LeadCreated',
            aggregateType: 'Lead',
            aggregateId: lead.id,
            organizationId: currentUser.organizationId,
            occurredAt: new Date().toISOString(),
          },
        });
      }

      if (lead.status !== 'LOST') {
        const now = new Date();
        await repositories.leads.update(scope, lead.id, {
          status: 'LOST',
          automationActive: false,
          wonAt: null,
          lostAt: now,
          lostReason: reason,
          nextActionAt: null,
        });
        await repositories.leads.recordHistory(scope, lead.id, {
          userId: currentUser.id,
          action: 'LEAD_LOST',
          before: { status: lead.status },
          after: {
            status: 'LOST',
            lostReason: reason,
            qualificationStatus: created ? 'NOT_STARTED' : undefined,
          },
        });
        await repositories.auditLogs.record(scope, {
          userId: currentUser.id,
          entityType: 'Lead',
          entityId: lead.id,
          action: 'LEAD_LOST',
          before: { status: lead.status },
          after: { status: 'LOST', lostReason: reason },
        });
        await repositories.outbox.enqueue(scope, {
          type: 'DOMAIN_EVENT',
          payload: {
            eventName: 'LeadLost',
            aggregateType: 'Lead',
            aggregateId: lead.id,
            organizationId: currentUser.organizationId,
            occurredAt: now.toISOString(),
          },
        });
      }

      await repositories.followUps.cancelPendingForConversation(
        scope,
        conversationId,
        'LEAD_LOST',
      );
      await repositories.followUps.cancelPendingForLead(
        scope,
        lead.id,
        'LEAD_LOST',
      );
      await repositories.conversations.transitionAutomation(
        scope,
        conversationId,
        'CLOSED',
        { userId: currentUser.id, reason: 'LEAD_LOST' },
      );
      await repositories.conversations.updateStatus(
        scope,
        conversationId,
        'CLOSED',
      );

      return { updated: lead.status !== 'LOST', leadId: lead.id, created };
    });
  }

  async assume(currentUser: AuthenticatedUser, id: string) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: currentUser.organizationId };
      const conversation = await repositories.conversations.findById(scope, id);
      if (!conversation) throw new NotFoundException('Conversation not found.');
      await repositories.conversations.assign(scope, id, currentUser.id);
      await repositories.conversations.transitionAutomation(
        scope,
        id,
        'WAITING_HUMAN',
        { userId: currentUser.id, reason: 'ASSUMED_BY_AGENT' },
      );
      await repositories.conversations.requestHuman(
        scope,
        id,
        'ASSUMED_BY_AGENT',
        currentUser.id,
      );
      await repositories.followUps.cancelPendingForConversation(
        scope,
        id,
        'ASSUMED_BY_AGENT',
        'LEAD_NURTURE',
      );
      if (conversation.leadId) {
        await repositories.leads.update(scope, conversation.leadId, {
          nextActionAt: null,
        });
      }
      await repositories.auditLogs.record(scope, {
        userId: currentUser.id,
        entityType: 'Conversation',
        entityId: id,
        action: 'CONVERSATION_ASSUMED',
        before: { assignedUserId: conversation.assignedUserId },
        after: { assignedUserId: currentUser.id },
      });
      return {
        assignedUserId: currentUser.id,
        automationState: 'WAITING_HUMAN',
      };
    });
  }

  async setAutomation(
    currentUser: AuthenticatedUser,
    id: string,
    paused: boolean,
    reason?: string,
  ) {
    return withTransaction(async (repositories) => {
      const scope = { organizationId: currentUser.organizationId };
      const conversation = await repositories.conversations.findById(scope, id);
      if (!conversation) throw new NotFoundException('Conversation not found.');
      if (paused) {
        await repositories.conversations.transitionAutomation(
          scope,
          id,
          'PAUSED',
          { userId: currentUser.id, reason: reason ?? 'MANUAL_PAUSE' },
        );
        await repositories.conversations.pauseAutomation(scope, id, {
          userId: currentUser.id,
          reason,
        });
        await repositories.followUps.cancelPendingForConversation(
          scope,
          id,
          'AUTOMATION_PAUSED',
        );
        if (conversation.leadId) {
          await repositories.leads.update(scope, conversation.leadId, {
            nextActionAt: null,
          });
        }
      } else {
        const transition = await repositories.conversations.lastStateTransition(
          scope,
          id,
        );
        const resumeState =
          transition?.toState === 'PAUSED' &&
          !['PAUSED', 'WAITING_HUMAN', 'CLOSED'].includes(transition.fromState)
            ? transition.fromState
            : 'AWAITING_SERVICE';
        await repositories.conversations.resumeAutomation(
          scope,
          id,
          resumeState,
        );
        await repositories.conversations.transitionAutomation(
          scope,
          id,
          resumeState,
          { userId: currentUser.id, reason: 'MANUAL_RESUME' },
        );
      }
      await repositories.auditLogs.record(scope, {
        userId: currentUser.id,
        entityType: 'Conversation',
        entityId: id,
        action: paused ? 'AUTOMATION_PAUSED' : 'AUTOMATION_RESUMED',
        after: { reason },
      });
      return { paused };
    });
  }

  async addNote(
    currentUser: AuthenticatedUser,
    conversationId: string,
    content?: string,
  ) {
    const normalized = content?.trim();
    if (!normalized || normalized.length > 5_000) {
      throw new BadRequestException('Note must contain 1 to 5000 characters.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: currentUser.organizationId };
      const conversation = await repositories.conversations.findById(
        scope,
        conversationId,
      );
      if (!conversation) throw new NotFoundException('Conversation not found.');
      return repositories.conversations.addNote(scope, {
        conversationId,
        leadId: conversation.leadId ?? undefined,
        authorId: currentUser.id,
        content: normalized,
      });
    });
  }

  async editNote(
    currentUser: AuthenticatedUser,
    noteId: string,
    content?: string,
  ) {
    const normalized = content?.trim();
    if (!normalized || normalized.length > 5_000) {
      throw new BadRequestException('Note must contain 1 to 5000 characters.');
    }
    return withTransaction(async (repositories) => {
      const scope = { organizationId: currentUser.organizationId };
      const note = await repositories.conversations.findNote(scope, noteId);
      if (!note) throw new NotFoundException('Note not found.');
      if (
        note.authorId !== currentUser.id &&
        !['OWNER', 'ADMIN'].includes(currentUser.role)
      ) {
        throw new BadRequestException('Only the author can edit this note.');
      }
      const updated = await repositories.conversations.editNote(
        scope,
        noteId,
        currentUser.id,
        normalized,
      );
      await repositories.auditLogs.record(scope, {
        userId: currentUser.id,
        entityType: 'InternalNote',
        entityId: noteId,
        action: 'INTERNAL_NOTE_EDITED',
      });
      return updated;
    });
  }

  private integer(value: string | undefined, fallback: number, max = 10_000) {
    const number = Number.parseInt(value ?? '', 10);
    return Number.isFinite(number)
      ? Math.min(max, Math.max(1, number))
      : fallback;
  }
}

import { Injectable, Optional } from '@nestjs/common';
import type { NormalizedWebhookEvent } from '@pacec/contracts';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { logger } from '@pacec/logger';

import { QualificationEngine } from '../qualification/qualification.engine.js';
import { MediaStorageService } from './media-storage.service.js';

type WebhookProcessingInput = {
  organizationId: string;
  whatsappInstanceId: string;
  event: NormalizedWebhookEvent;
};

/** Keeps durable receipt independent from later business processing. */
@Injectable()
export class WebhookProcessingService {
  constructor(
    private readonly qualification: QualificationEngine = new QualificationEngine(),
    @Optional()
    private readonly mediaStorage?: MediaStorageService,
  ) {}

  schedule(input: WebhookProcessingInput) {
    queueMicrotask(() => {
      void this.process(input).catch((error: unknown) => {
        logger.error('webhook.processing.failed', {
          provider: input.event.provider,
          eventType: input.event.type,
          organizationId: input.organizationId,
          whatsappInstanceId: input.whatsappInstanceId,
          errorCode: error instanceof Error ? error.name : 'UNKNOWN',
        });
      });
    });
  }

  private async process(input: WebhookProcessingInput) {
    const repositories = createRepositories(getPrismaClient());
    await repositories.processedWebhooks.markProcessing(
      input.event.provider,
      input.event.externalEventId,
    );
    try {
      if (input.event.type === 'message.received') {
        await this.processInboundMessage(input);
      } else if (input.event.type.startsWith('message.')) {
        await this.processMessageStatus(input);
      } else if (input.event.type === 'instance.connection.updated') {
        await repositories.whatsappInstances.updateConnectionStatus(
          { organizationId: input.organizationId },
          input.whatsappInstanceId,
          input.event.connectionStatus ?? 'unknown',
          input.event.occurredAt,
        );
      }
      await repositories.processedWebhooks.markProcessed(
        input.event.provider,
        input.event.externalEventId,
      );
      logger.info(
        input.event.type === 'unknown'
          ? 'webhook.event.unknown'
          : 'webhook.event.processed',
        {
          provider: input.event.provider,
          eventType: input.event.type,
          organizationId: input.organizationId,
          whatsappInstanceId: input.whatsappInstanceId,
        },
      );
    } catch (error) {
      await repositories.processedWebhooks.markFailed(
        input.event.provider,
        input.event.externalEventId,
        this.errorMessage(error),
      );
      throw error;
    }
  }

  private async processInboundMessage(input: WebhookProcessingInput) {
    const event = input.event;
    if (!event.senderPhone || !event.providerMessageId) {
      throw new Error('Inbound message is missing phone or provider id.');
    }
    const senderPhone = event.senderPhone;
    const providerMessageId = event.providerMessageId;

    const result = await withTransaction(async (repositories) => {
      const scope = { organizationId: input.organizationId };
      const contact = await repositories.contacts.upsert(scope, {
        phone: senderPhone,
        name: event.senderName,
      });
      const existingLead = await repositories.leads.findActiveForContact(
        scope,
        contact.id,
      );
      const conversation = await repositories.conversations.findOrCreateActive(
        scope,
        {
          contactId: contact.id,
          whatsappInstanceId: input.whatsappInstanceId,
          leadId: existingLead?.id,
          lastMessageAt: event.occurredAt,
        },
      );
      const message = await repositories.messages.create(scope, {
        conversationId: conversation.id,
        whatsappInstanceId: input.whatsappInstanceId,
        direction: 'INBOUND',
        type: this.messageType(event.media?.mimeType),
        status: 'DELIVERED',
        content: event.text,
        providerMessageId,
        providerTimestamp: event.occurredAt,
      });
      const media = event.media
        ? await repositories.messageMedia.create(scope, {
            messageId: message.id,
            providerMediaId: event.media.id,
            mimeType: event.media.mimeType,
            fileName: event.media.fileName,
            sizeBytes: event.media.sizeBytes,
            status: 'PENDING',
          })
        : null;
      await repositories.followUps.cancelPendingForConversation(
        scope,
        conversation.id,
        'CONTACT_REPLIED',
      );
      if (conversation.leadId) {
        await repositories.leads.update(scope, conversation.leadId, {
          nextActionAt: null,
        });
      }
      return { contact, conversation, message, media };
    });

    logger.info('conversation.message.received', {
      provider: event.provider,
      eventType: event.type,
      organizationId: input.organizationId,
      contactId: result.contact.id,
      conversationId: result.conversation.id,
      messageId: result.message.id,
    });
    if (event.media && result.media) {
      if (this.mediaStorage) {
        await this.mediaStorage.ingest({
          organizationId: input.organizationId,
          messageMediaId: result.media.id,
          providerMediaId: event.media.id,
          sourceUrl: event.media.url,
          mimeType: event.media.mimeType,
          fileName: event.media.fileName,
          declaredSize: event.media.sizeBytes,
        });
      }
      await createRepositories(getPrismaClient()).conversations.requestHuman(
        { organizationId: input.organizationId },
        result.conversation.id,
        'UNSUPPORTED_MEDIA_MESSAGE',
      );
      return;
    }
    await this.qualification.handleInbound({
      organizationId: input.organizationId,
      contactId: result.contact.id,
      conversationId: result.conversation.id,
      whatsappInstanceId: input.whatsappInstanceId,
      text: event.text,
    });
  }

  private messageType(mimeType?: string) {
    if (!mimeType) return 'TEXT' as const;
    if (mimeType.startsWith('image/')) return 'IMAGE' as const;
    if (mimeType.startsWith('audio/')) return 'AUDIO' as const;
    if (mimeType.startsWith('video/')) return 'VIDEO' as const;
    return 'DOCUMENT' as const;
  }

  private async processMessageStatus(input: WebhookProcessingInput) {
    const event = input.event;
    if (!event.providerMessageId) return;
    const statuses = {
      'message.sent': 'SENT',
      'message.delivered': 'DELIVERED',
      'message.read': 'READ',
      'message.failed': 'FAILED',
    } as const;
    const status = statuses[event.type as keyof typeof statuses];
    if (!status) return;
    const result = await createRepositories(
      getPrismaClient(),
    ).messages.updateProviderStatus(
      { organizationId: input.organizationId },
      event.providerMessageId,
      status,
      event.occurredAt,
      event.failureCode,
    );
    if (result.invalidTransition) {
      logger.info('message.status.transition.ignored', {
        organizationId: input.organizationId,
        provider: event.provider,
        messageId: event.providerMessageId,
        requestedStatus: status,
      });
    }
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Unknown processing error.';
  }
}

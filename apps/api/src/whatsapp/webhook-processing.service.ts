import { randomUUID } from 'node:crypto';

import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { NormalizedWebhookEvent } from '@pacec/contracts';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { logger } from '@pacec/logger';
import { z } from 'zod';

import { QualificationEngine } from '../qualification/qualification.engine.js';
import { MediaStorageService } from './media-storage.service.js';

type WebhookProcessingInput = {
  organizationId: string;
  whatsappInstanceId: string;
  event: NormalizedWebhookEvent;
};

type ClaimedWebhook = {
  id: string;
  organizationId: string;
  provider: string;
  externalEventId: string;
  eventType: string;
  normalizedEvent: unknown;
  attempts: number;
  maxAttempts: number;
};

const eventTypeSchema = z.enum([
  'message.received',
  'message.sent',
  'message.delivered',
  'message.read',
  'message.failed',
  'instance.connection.updated',
  'unknown',
]);

const storedWebhookSchema = z.object({
  provider: z.string().min(1),
  externalEventId: z.string().min(1),
  providerInstanceId: z.string().min(1).optional(),
  type: eventTypeSchema,
  occurredAt: z.string().datetime(),
  senderPhone: z.string().optional(),
  providerMessageId: z.string().optional(),
  text: z.string().optional(),
  senderName: z.string().optional(),
  connectionStatus: z.string().optional(),
  failureCode: z.string().optional(),
  selection: z
    .object({
      id: z.string().min(1),
      title: z.string().optional(),
    })
    .optional(),
  media: z
    .object({
      id: z.string().min(1),
      url: z.string().optional(),
      mimeType: z.string().min(1),
      fileName: z.string().optional(),
      sizeBytes: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

/**
 * Claims durable webhook rows and applies each event atomically with its
 * business effects. The database remains the queue, so API restarts do not
 * lose accepted deliveries.
 */
@Injectable()
export class WebhookProcessingService implements OnModuleInit, OnModuleDestroy {
  private runPromise?: Promise<void>;
  private interval?: ReturnType<typeof setInterval>;
  private readonly workerId = `webhook-${randomUUID()}`;
  private readonly pollIntervalMs = 1_000;

  constructor(
    private readonly qualification: QualificationEngine = new QualificationEngine(),
    @Optional()
    private readonly mediaStorage?: MediaStorageService,
  ) {}

  onModuleInit() {
    this.interval = setInterval(() => void this.tick(), this.pollIntervalMs);
    this.schedule();
  }

  async onModuleDestroy() {
    if (this.interval) clearInterval(this.interval);
    await this.runPromise;
  }

  schedule() {
    void this.tick();
  }

  tick() {
    if (this.runPromise) return this.runPromise;
    this.runPromise = this.drain().finally(() => {
      this.runPromise = undefined;
    });
    return this.runPromise;
  }

  private async drain() {
    for (;;) {
      const item = await withTransaction((repositories) =>
        repositories.processedWebhooks.claimNext(this.workerId),
      );
      if (!item) return;
      await this.processClaimed(item);
    }
  }

  private async processClaimed(item: ClaimedWebhook) {
    try {
      const event = this.restoreEvent(item.normalizedEvent);
      if (!event.providerInstanceId) {
        throw new Error('Stored webhook event has no provider instance id.');
      }
      const instance = await createRepositories(
        getPrismaClient(),
      ).whatsappInstances.findActiveByProviderExternalId(
        'UAZAPI',
        event.providerInstanceId,
      );
      if (!instance || instance.organizationId !== item.organizationId) {
        throw new Error('Stored webhook instance is unavailable.');
      }
      await this.process(
        {
          organizationId: item.organizationId,
          whatsappInstanceId: instance.id,
          event,
        },
        item.id,
      );
    } catch (error) {
      await createRepositories(
        getPrismaClient(),
      ).processedWebhooks.markAttemptFailed(
        item.id,
        item.attempts,
        item.maxAttempts,
        this.errorMessage(error),
      );
      logger.error('webhook.processing.failed', {
        provider: item.provider,
        eventType: item.eventType,
        organizationId: item.organizationId,
        externalEventId: item.externalEventId,
        attempts: item.attempts,
        errorCode: error instanceof Error ? error.name : 'UNKNOWN',
      });
    }
  }

  private async process(input: WebhookProcessingInput, webhookEventId: string) {
    if (input.event.type === 'message.received') {
      await this.processInboundMessage(input, webhookEventId);
    } else {
      await withTransaction(async (repositories) => {
        if (input.event.type.startsWith('message.')) {
          await this.processMessageStatus(input, repositories);
        } else if (input.event.type === 'instance.connection.updated') {
          await repositories.whatsappInstances.updateConnectionStatus(
            { organizationId: input.organizationId },
            input.whatsappInstanceId,
            input.event.connectionStatus ?? 'unknown',
            input.event.occurredAt,
          );
        }
        await repositories.processedWebhooks.markProcessedById(webhookEventId);
      });
    }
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
  }

  private async processInboundMessage(
    input: WebhookProcessingInput,
    webhookEventId: string,
  ) {
    const event = input.event;
    if (!event.senderPhone || !event.providerMessageId) {
      throw new Error('Inbound message is missing phone or provider id.');
    }
    const senderPhone = event.senderPhone;
    const providerMessageId = event.providerMessageId;
    const streamKey = [
      input.organizationId,
      input.whatsappInstanceId,
      senderPhone,
    ].join(':');

    const result = await withTransaction(async (repositories) => {
      await repositories.conversations.acquireAutomationStreamLock(streamKey);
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
        'LEAD_NURTURE',
      );
      if (conversation.leadId) {
        await repositories.leads.update(scope, conversation.leadId, {
          nextActionAt: null,
        });
      }
      if (event.media && media) {
        await repositories.conversations.requestHuman(
          scope,
          conversation.id,
          'UNSUPPORTED_MEDIA_MESSAGE',
        );
      } else {
        await this.qualification.handleInbound(
          {
            organizationId: input.organizationId,
            contactId: contact.id,
            conversationId: conversation.id,
            whatsappInstanceId: input.whatsappInstanceId,
            text: event.text,
            selectionId: event.selection?.id,
          },
          repositories,
        );
      }
      await repositories.processedWebhooks.markProcessedById(webhookEventId);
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
    if (event.media && result.media && this.mediaStorage) {
      await this.mediaStorage
        .ingest({
          organizationId: input.organizationId,
          messageMediaId: result.media.id,
          providerMediaId: event.media.id,
          sourceUrl: event.media.url,
          mimeType: event.media.mimeType,
          fileName: event.media.fileName,
          declaredSize: event.media.sizeBytes,
        })
        .catch((error: unknown) => {
          logger.error('media.ingestion.failed', {
            organizationId: input.organizationId,
            messageMediaId: result.media?.id,
            errorCode: error instanceof Error ? error.name : 'UNKNOWN',
          });
        });
    }
  }

  private messageType(mimeType?: string) {
    if (!mimeType) return 'TEXT' as const;
    if (mimeType.startsWith('image/')) return 'IMAGE' as const;
    if (mimeType.startsWith('audio/')) return 'AUDIO' as const;
    if (mimeType.startsWith('video/')) return 'VIDEO' as const;
    return 'DOCUMENT' as const;
  }

  private async processMessageStatus(
    input: WebhookProcessingInput,
    repositories: ReturnType<typeof createRepositories>,
  ) {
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
    const result = await repositories.messages.updateProviderStatus(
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

  private restoreEvent(value: unknown): NormalizedWebhookEvent {
    const parsed = storedWebhookSchema.parse(value);
    return {
      ...parsed,
      occurredAt: new Date(parsed.occurredAt),
      rawPayload: undefined,
    };
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Unknown processing error.';
  }
}

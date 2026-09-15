import { randomUUID } from 'node:crypto';

import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import {
  type NormalizedWebhookEvent,
  qualityCircuitReason,
  WHATSAPP_QUALITY_POLICY,
} from '@pacec/contracts';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { logger } from '@pacec/logger';
import { z } from 'zod';

import { ProcessesService } from '../processes/processes.service.js';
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
  clientMessageId: z.string().optional(),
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
    private readonly processes: ProcessesService = new ProcessesService(),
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
        event.provider === 'meta_cloud' ? 'META_CLOUD' : 'UAZAPI',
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
    // On a media retry, business effects are already committed. Resume only the download.
    const existing = await getPrismaClient().message.findFirst({
      where: { organizationId: input.organizationId, providerMessageId },
      include: { media: true },
    });
    if (existing) {
      const media = existing.media[0];
      if (
        event.media &&
        media &&
        !['AVAILABLE', 'QUARANTINED'].includes(media.status) &&
        this.mediaStorage
      ) {
        await this.mediaStorage.ingest({
          organizationId: input.organizationId,
          whatsappInstanceId: input.whatsappInstanceId,
          messageMediaId: media.id,
          providerMediaId: event.media.id,
          mimeType: event.media.mimeType,
          fileName: event.media.fileName,
        });
      }
      await createRepositories(
        getPrismaClient(),
      ).processedWebhooks.markProcessedById(webhookEventId);
      return;
    }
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
      const consent = await this.recordInboundConsent(
        repositories,
        scope,
        contact.id,
        Boolean(contact.optedOutAt),
        event,
      );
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
      if (consent === 'REGRANTED') {
        await repositories.conversations.resumeAutomation(
          scope,
          conversation.id,
          'NEW',
        );
      }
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
      const processDocument =
        event.media && media && conversation.leadId
          ? await this.processes.associateInboundMedia(repositories, {
              organizationId: input.organizationId,
              leadId: conversation.leadId,
              messageMediaId: media.id,
              mimeType: event.media.mimeType,
              fileName: event.media.fileName,
              caption: event.text,
            })
          : null;
      const explicitOptOut = this.isExplicitOptOut(event.text);
      const processText =
        !event.media && conversation.leadId && !explicitOptOut
          ? await this.processes.associateInboundText(repositories, {
              organizationId: input.organizationId,
              leadId: conversation.leadId,
              text: event.text,
            })
          : null;
      await repositories.followUps.cancelPendingForConversation(
        scope,
        conversation.id,
        'CONTACT_REPLIED',
        'LEAD_NURTURE',
      );
      await repositories.followUps.cancelPendingForConversation(
        scope,
        conversation.id,
        'CONTACT_REPLIED',
        'QUALIFICATION_ABANDONED',
      );
      if (conversation.leadId) {
        await repositories.leads.update(scope, conversation.leadId, {
          nextActionAt: null,
        });
      }
      if (
        (processDocument?.associated &&
          processDocument.collectionSubmissionComplete) ||
        processText?.collectionSubmissionComplete
      ) {
        await repositories.followUps.cancelPendingForConversation(
          scope,
          conversation.id,
          'DOCUMENT_RECEIVED',
          'DOCUMENT_PENDING',
        );
      }
      if (event.media && media) {
        if (!processDocument?.associated) {
          await repositories.conversations.requestHuman(
            scope,
            conversation.id,
            'UNASSOCIATED_DOCUMENT_REVIEW',
          );
        }
        const instance = await repositories.whatsappInstances.findById(
          scope,
          input.whatsappInstanceId,
        );
        if (instance) {
          const receiptText = processDocument?.associated
            ? `Arquivo recebido e vinculado a “${processDocument.documentType}”. A equipe fará a validação no painel.`
            : processDocument?.reviewNotes === 'MIME_TYPE_NOT_ACCEPTED'
              ? 'O formato deste arquivo não é aceito para o item informado. Envie uma imagem JPEG/PNG ou um PDF.'
              : 'Arquivo recebido, mas preciso da legenda para vinculá-lo corretamente. Envie novamente um arquivo por mensagem com a legenda *CNH*, *RG* ou *COMPROVANTE DE ENDEREÇO*.';
          const receiptMessage = await repositories.messages.create(scope, {
            conversationId: conversation.id,
            whatsappInstanceId: instance.id,
            clientMessageId: randomUUID(),
            direction: 'OUTBOUND',
            type: 'TEXT',
            status: 'QUEUED',
            content: receiptText,
          });
          await repositories.outbox.enqueue(scope, {
            type: 'WHATSAPP_SEND',
            conversationId: conversation.id,
            messageId: receiptMessage.id,
            payload: {
              organizationId: input.organizationId,
              messageId: receiptMessage.id,
              clientMessageId: receiptMessage.clientMessageId,
              recipientPhone: contact.phone,
              content: { kind: 'text', text: receiptText },
              provider: instance.provider,
              externalInstanceId: instance.externalInstanceId,
            },
          });
        }
      } else if (processText?.handled) {
        const instance = await repositories.whatsappInstances.findById(
          scope,
          input.whatsappInstanceId,
        );
        if (instance) {
          const receiptText = processText.accepted
            ? processText.collectionCompleted
              ? `Dados recebidos: ${processText.itemNames?.join(', ')}. Todos os itens obrigatórios foram entregues.`
              : processText.collectionSubmissionComplete
                ? `Dados recebidos: ${processText.itemNames?.join(', ')}. Todos os itens obrigatórios foram recebidos; os documentos seguem em análise.`
                : `Dados recebidos: ${processText.itemNames?.join(', ')}. Você pode enviar os demais itens em qualquer ordem.`
            : processText.guidance!;
          const receiptMessage = await repositories.messages.create(scope, {
            conversationId: conversation.id,
            whatsappInstanceId: instance.id,
            clientMessageId: randomUUID(),
            direction: 'OUTBOUND',
            type: 'TEXT',
            status: 'QUEUED',
            content: receiptText,
          });
          await repositories.outbox.enqueue(scope, {
            type: 'WHATSAPP_SEND',
            conversationId: conversation.id,
            messageId: receiptMessage.id,
            payload: {
              organizationId: input.organizationId,
              messageId: receiptMessage.id,
              clientMessageId: receiptMessage.clientMessageId,
              recipientPhone: contact.phone,
              content: { kind: 'text', text: receiptText },
              provider: instance.provider,
              externalInstanceId: instance.externalInstanceId,
            },
          });
        }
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
      if (explicitOptOut) {
        await this.evaluateQualityCircuit(
          repositories,
          scope,
          input.whatsappInstanceId,
          false,
        );
      }
      if (!media || !this.mediaStorage)
        await repositories.processedWebhooks.markProcessedById(webhookEventId);
      return {
        contact,
        conversation,
        message,
        media,
        processDocument,
        processText,
      };
    });

    logger.info('conversation.message.received', {
      provider: event.provider,
      eventType: event.type,
      organizationId: input.organizationId,
      contactId: result.contact.id,
      conversationId: result.conversation.id,
      messageId: result.message.id,
      processDocumentId: result.processDocument?.id,
      processDocumentAssociated: result.processDocument?.associated,
      processTextHandled: result.processText?.handled,
      processTextAccepted: result.processText?.accepted,
      processCollectionCompleted: result.processText?.collectionCompleted,
      processCollectionSubmissionComplete:
        (result.processDocument?.associated
          ? result.processDocument.collectionSubmissionComplete
          : undefined) ?? result.processText?.collectionSubmissionComplete,
    });
    if (event.media && result.media && this.mediaStorage) {
      await this.mediaStorage.ingest({
        organizationId: input.organizationId,
        messageMediaId: result.media.id,
        whatsappInstanceId: input.whatsappInstanceId,
        providerMediaId: event.media.id,
        sourceUrl: event.media.url,
        mimeType: event.media.mimeType,
        fileName: event.media.fileName,
        declaredSize: event.media.sizeBytes,
      });
      await createRepositories(
        getPrismaClient(),
      ).processedWebhooks.markProcessedById(webhookEventId);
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
    let previous = await repositories.messages.findByProviderMessageId(
      { organizationId: input.organizationId },
      event.providerMessageId,
    );
    if (!previous && event.provider === 'meta_cloud' && event.clientMessageId) {
      const pending = await repositories.messages.findByClientMessageId(
        { organizationId: input.organizationId },
        event.clientMessageId,
      );
      if (
        pending?.direction === 'OUTBOUND' &&
        pending.whatsappInstanceId === input.whatsappInstanceId &&
        !pending.providerMessageId &&
        pending.providerSendStartedAt
      ) {
        await repositories.messages.markSent(
          { organizationId: input.organizationId },
          pending.id,
          event.providerMessageId,
          event.occurredAt,
        );
        previous = pending;
      }
    }
    // Status callbacks can beat the send response/outbox transaction.
    if (!previous && event.provider === 'meta_cloud')
      throw new Error('META_STATUS_AWAITING_SEND_RESULT');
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
    } else if (status === 'FAILED' && previous?.whatsappInstanceId) {
      await this.evaluateQualityCircuit(
        repositories,
        { organizationId: input.organizationId },
        previous.whatsappInstanceId,
        true,
      );
    }
  }

  private async recordInboundConsent(
    repositories: ReturnType<typeof createRepositories>,
    scope: { organizationId: string },
    contactId: string,
    currentlyOptedOut: boolean,
    event: NormalizedWebhookEvent,
  ) {
    if (this.isExplicitOptOut(event.text)) return 'UNCHANGED' as const;
    const latest = await repositories.contacts.latestWhatsAppConsent(
      scope,
      contactId,
    );
    if (
      event.provider === 'meta_cloud' &&
      latest &&
      event.occurredAt <= latest.occurredAt
    )
      return 'UNCHANGED' as const;
    if (latest?.action === 'GRANTED') return 'UNCHANGED' as const;
    if (
      (latest?.action === 'REVOKED' || currentlyOptedOut) &&
      !this.isExplicitOptIn(event.text)
    ) {
      return 'UNCHANGED' as const;
    }
    await repositories.contacts.recordWhatsAppConsent(scope, {
      contactId,
      action: 'GRANTED',
      source:
        latest?.action === 'REVOKED' || currentlyOptedOut
          ? 'WHATSAPP_EXPLICIT_REOPT_IN'
          : 'WHATSAPP_USER_INITIATED',
      categories: ['SERVICE'],
      evidence: `provider-message:${event.providerMessageId}`,
      occurredAt: new Date(),
    });
    return latest?.action === 'REVOKED' || currentlyOptedOut
      ? ('REGRANTED' as const)
      : ('GRANTED' as const);
  }

  private isExplicitOptIn(text?: string) {
    const normalized = text
      ?.normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    return [
      'iniciar',
      'quero iniciar',
      'aceito receber mensagens',
      'autorizo o atendimento',
    ].includes(normalized ?? '');
  }

  private isExplicitOptOut(text?: string) {
    const normalized = text
      ?.normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    return [
      'sair',
      'parar',
      'cancelar mensagens',
      'nao quero receber',
      'remover meu contato',
    ].some((keyword) => normalized?.includes(keyword));
  }

  private async evaluateQualityCircuit(
    repositories: ReturnType<typeof createRepositories>,
    scope: { organizationId: string },
    instanceId: string,
    incrementFailure: boolean,
  ) {
    const now = new Date();
    if (incrementFailure) {
      await repositories.whatsappInstances.recordQualityFailure(
        scope,
        instanceId,
        now,
      );
    }
    const snapshot = await repositories.whatsappInstances.qualitySnapshot(
      scope,
      instanceId,
      WHATSAPP_QUALITY_POLICY.lookbackHours,
      now,
    );
    if (!snapshot) return;
    const reason = qualityCircuitReason(snapshot);
    if (!reason) return;
    const opened = await repositories.whatsappInstances.openQualityCircuit(
      scope,
      instanceId,
      reason,
      now,
    );
    if (!opened.count) return;
    const recipients =
      await repositories.users.listNotificationRecipients(scope);
    if (recipients.length) {
      await repositories.notifications.createMany(scope, {
        userIds: recipients.map((user) => user.id),
        type: 'WHATSAPP_CIRCUIT_OPEN',
        entityType: 'WhatsAppInstance',
        entityId: instanceId,
        title: `Envios do WhatsApp pausados: ${reason}`,
      });
    }
    logger.error('whatsapp.quality_circuit.opened', {
      organizationId: scope.organizationId,
      whatsappInstanceId: instanceId,
      reason,
      outboundMessages: snapshot.outboundMessages,
      failedMessages: snapshot.failedMessages,
      contactedRecipients: snapshot.contactedRecipients,
      optedOutRecipients: snapshot.optedOutRecipients,
    });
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

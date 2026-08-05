import { randomUUID } from 'node:crypto';

import { decryptSecret } from '@pacec/config/secret-crypto';
import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { logger } from '@pacec/logger';
import {
  isUazapiError,
  UazapiHttpClient,
  UazapiWhatsAppProvider,
} from '@pacec/whatsapp';
import { z } from 'zod';

import type { WorkerEnvironment } from './config/env.js';

const outboundMessageBaseSchema = z.object({
  organizationId: z.string().uuid(),
  messageId: z.string().uuid(),
  clientMessageId: z.string().min(1),
  recipientPhone: z.string().min(8).max(20),
  provider: z.string(),
  externalInstanceId: z.string().min(1),
});

const outboundContentSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    text: z.string().min(1).max(4_096),
  }),
  z.object({
    kind: z.literal('choice'),
    body: z.string().min(1).max(4_096),
    options: z
      .array(
        z.object({
          id: z.string().min(1).max(200),
          title: z.string().min(1).max(100),
          description: z.string().min(1).max(200).optional(),
        }),
      )
      .min(1)
      .max(10),
    presentation: z.enum(['auto', 'button', 'list']).optional(),
    footer: z.string().min(1).max(200).optional(),
    listButton: z.string().min(1).max(50).optional(),
  }),
]);

const outboundMessagePayloadSchema = outboundMessageBaseSchema.extend({
  content: outboundContentSchema,
});

const legacySendTextPayloadSchema = outboundMessageBaseSchema.extend({
  text: z.string().min(1).max(4_096),
});

type OutboundMessagePayload = z.infer<typeof outboundMessagePayloadSchema>;

class DeliveryError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly code: string,
  ) {
    super(message);
  }
}

export class OutboxProcessor {
  private running = false;

  constructor(
    private readonly environment: WorkerEnvironment,
    private readonly workerId = `worker-${randomUUID()}`,
  ) {}

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const item = await withTransaction((repositories) =>
          repositories.outbox.claimNext(this.workerId),
        );
        if (!item) return;
        await this.process(item);
      }
    } finally {
      this.running = false;
    }
  }

  private async process(item: {
    id: string;
    organizationId: string;
    messageId: string | null;
    type: string;
    payload: unknown;
    attempts: number;
    maxAttempts: number;
  }) {
    const repositories = createRepositories(getPrismaClient());
    try {
      if (item.type === 'DOMAIN_EVENT') {
        const payload = z
          .object({
            eventName: z.string().min(1).max(100),
            aggregateType: z.string().min(1).max(100),
            aggregateId: z.string().uuid(),
            organizationId: z.string().uuid(),
          })
          .passthrough()
          .parse(item.payload);
        await repositories.outbox.markCompleted(item.id);
        logger.info('domain.event.published', {
          organizationId: item.organizationId,
          event: payload.eventName,
          aggregateType: payload.aggregateType,
          aggregateId: payload.aggregateId,
        });
        return;
      }
      if (!['WHATSAPP_SEND', 'WHATSAPP_SEND_TEXT'].includes(item.type)) {
        throw new DeliveryError(
          'Unsupported outbox type.',
          false,
          'UNSUPPORTED',
        );
      }
      if (item.messageId) {
        const followUp = await repositories.followUps.findByMessageId(
          { organizationId: item.organizationId },
          item.messageId,
        );
        if (followUp?.status === 'CANCELED') {
          await repositories.outbox.markCanceled(item.id);
          logger.info('outbox.message.canceled', {
            organizationId: item.organizationId,
            messageId: item.messageId,
            reason: 'FOLLOW_UP_CANCELED',
          });
          return;
        }
      }
      const payload = this.parseOutboundPayload(item.type, item.payload);
      const sent = await this.sendMessage(payload);
      await withTransaction(async (transactionRepositories) => {
        await transactionRepositories.outbox.markCompleted(item.id);
        if (item.messageId) {
          await transactionRepositories.messages.markSent(
            { organizationId: item.organizationId },
            item.messageId,
            sent.providerMessageId,
            sent.acceptedAt,
          );
          await transactionRepositories.followUps.completeDeliveryForMessage(
            { organizationId: item.organizationId },
            item.messageId,
          );
        }
      });
      logger.info('outbox.message.sent', {
        organizationId: item.organizationId,
        messageId: item.messageId,
        provider: this.environment.WHATSAPP_PROVIDER,
        attempts: item.attempts,
      });
    } catch (error) {
      const failure = this.normalizeError(error);
      await repositories.outbox.markAttemptFailed(
        item.id,
        item.attempts,
        item.maxAttempts,
        failure.message,
        failure.retryable,
      );
      const terminal = !failure.retryable || item.attempts >= item.maxAttempts;
      if (terminal && item.messageId) {
        await repositories.messages.markFailed(
          { organizationId: item.organizationId },
          item.messageId,
          failure.code,
        );
        await repositories.followUps.markDeliveryFailedForMessage(
          { organizationId: item.organizationId },
          item.messageId,
          failure.message,
        );
      }
      logger.error('outbox.message.failed', {
        organizationId: item.organizationId,
        messageId: item.messageId,
        provider: this.environment.WHATSAPP_PROVIDER,
        attempts: item.attempts,
        retryable: failure.retryable,
        errorCode: failure.code,
      });
    }
  }

  private parseOutboundPayload(
    type: string,
    payload: unknown,
  ): OutboundMessagePayload {
    if (type === 'WHATSAPP_SEND_TEXT') {
      const legacy = legacySendTextPayloadSchema.parse(payload);
      return {
        organizationId: legacy.organizationId,
        messageId: legacy.messageId,
        clientMessageId: legacy.clientMessageId,
        recipientPhone: legacy.recipientPhone,
        provider: legacy.provider,
        externalInstanceId: legacy.externalInstanceId,
        content: { kind: 'text', text: legacy.text },
      };
    }
    return outboundMessagePayloadSchema.parse(payload);
  }

  private async sendMessage(payload: OutboundMessagePayload) {
    if (this.environment.WHATSAPP_PROVIDER === 'mock') {
      return {
        providerMessageId: `mock-${randomUUID()}`,
        acceptedAt: new Date(),
      };
    }
    if (payload.provider !== 'UAZAPI') {
      throw new DeliveryError(
        'Unsupported WhatsApp provider.',
        false,
        'UNSUPPORTED_PROVIDER',
      );
    }
    const instance = await createRepositories(
      getPrismaClient(),
    ).whatsappInstances.findByExternalId(
      { organizationId: payload.organizationId },
      'UAZAPI',
      payload.externalInstanceId,
    );
    if (!instance?.isActive) {
      throw new DeliveryError(
        'WhatsApp instance is unavailable.',
        false,
        'WHATSAPP_INSTANCE_UNAVAILABLE',
      );
    }
    let token: string | undefined;
    try {
      token = instance.accessTokenEncrypted
        ? decryptSecret(
            instance.accessTokenEncrypted,
            this.environment.ENCRYPTION_KEY ?? '',
          )
        : this.environment.UAZAPI_TOKEN;
    } catch {
      throw new DeliveryError(
        'WhatsApp instance credentials could not be decrypted.',
        false,
        'WHATSAPP_CREDENTIALS_INVALID',
      );
    }
    if (!token || !this.environment.UAZAPI_BASE_URL) {
      throw new DeliveryError(
        'WhatsApp instance credentials are unavailable.',
        false,
        'WHATSAPP_CREDENTIALS_UNAVAILABLE',
      );
    }
    try {
      const provider = new UazapiWhatsAppProvider(
        new UazapiHttpClient({
          baseUrl: this.environment.UAZAPI_BASE_URL,
          token,
          timeoutMs: this.environment.UAZAPI_TIMEOUT_MS,
          maxRetries: 0,
        }),
        {
          instanceId: instance.externalInstanceId,
          webhookSecret: '',
        },
      );
      if (payload.content.kind === 'choice') {
        return provider.sendChoice({
          organizationId: payload.organizationId,
          recipientPhone: payload.recipientPhone,
          body: payload.content.body,
          options: payload.content.options,
          presentation: payload.content.presentation,
          footer: payload.content.footer,
          listButton: payload.content.listButton,
          clientMessageId: payload.clientMessageId,
        });
      }
      return provider.sendText({
        organizationId: payload.organizationId,
        recipientPhone: payload.recipientPhone,
        text: payload.content.text,
        clientMessageId: payload.clientMessageId,
      });
    } catch (error) {
      if (isUazapiError(error)) {
        throw new DeliveryError(error.message, error.retryable, error.code);
      }
      throw error;
    }
  }

  private normalizeError(error: unknown): DeliveryError {
    if (error instanceof DeliveryError) return error;
    if (error instanceof z.ZodError) {
      return new DeliveryError(
        'Invalid outbox payload.',
        false,
        'INVALID_PAYLOAD',
      );
    }
    return new DeliveryError('Network delivery failed.', true, 'NETWORK_ERROR');
  }
}

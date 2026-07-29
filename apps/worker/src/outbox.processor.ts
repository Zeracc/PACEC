import { randomUUID } from 'node:crypto';

import {
  createRepositories,
  getPrismaClient,
  withTransaction,
} from '@pacec/database';
import { logger } from '@pacec/logger';
import { z } from 'zod';

import type { WorkerEnvironment } from './config/env.js';

const sendTextPayloadSchema = z.object({
  organizationId: z.string().uuid(),
  messageId: z.string().uuid(),
  clientMessageId: z.string().min(1),
  recipientPhone: z.string().min(8).max(20),
  text: z.string().min(1).max(4_096),
  provider: z.string(),
  externalInstanceId: z.string().min(1),
});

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
      if (item.type !== 'WHATSAPP_SEND_TEXT') {
        throw new DeliveryError(
          'Unsupported outbox type.',
          false,
          'UNSUPPORTED',
        );
      }
      const payload = sendTextPayloadSchema.parse(item.payload);
      const sent = await this.sendText(payload);
      await withTransaction(async (transactionRepositories) => {
        await transactionRepositories.outbox.markCompleted(item.id);
        if (item.messageId) {
          await transactionRepositories.messages.markSent(
            { organizationId: item.organizationId },
            item.messageId,
            sent.providerMessageId,
            sent.acceptedAt,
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
      if (
        (!failure.retryable || item.attempts >= item.maxAttempts) &&
        item.messageId
      ) {
        await repositories.messages.markFailed(
          { organizationId: item.organizationId },
          item.messageId,
          failure.code,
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

  private async sendText(payload: z.infer<typeof sendTextPayloadSchema>) {
    if (this.environment.WHATSAPP_PROVIDER === 'mock') {
      return {
        providerMessageId: `mock-${randomUUID()}`,
        acceptedAt: new Date(),
      };
    }
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      this.environment.UAZAPI_TIMEOUT_MS,
    );
    try {
      const response = await fetch(
        `${this.environment.UAZAPI_BASE_URL?.replace(/\/$/, '')}/send/text`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            token: this.environment.UAZAPI_TOKEN ?? '',
            'x-idempotency-key': payload.clientMessageId,
          },
          body: JSON.stringify({
            number: payload.recipientPhone,
            text: payload.text,
          }),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        throw new DeliveryError(
          'Uazapi delivery failed.',
          response.status === 408 ||
            response.status === 429 ||
            response.status >= 500,
          `UAZAPI_HTTP_${response.status}`,
        );
      }
      const body = (await response.json()) as {
        id?: string;
        messageid?: string;
      };
      const providerMessageId = body.messageid ?? body.id;
      if (!providerMessageId) {
        throw new DeliveryError(
          'Uazapi response has no message id.',
          false,
          'UAZAPI_INVALID_RESPONSE',
        );
      }
      return { providerMessageId, acceptedAt: new Date() };
    } finally {
      clearTimeout(timeout);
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
    if (error instanceof Error && error.name === 'AbortError') {
      return new DeliveryError('Uazapi timeout.', true, 'UAZAPI_TIMEOUT');
    }
    return new DeliveryError('Network delivery failed.', true, 'NETWORK_ERROR');
  }
}

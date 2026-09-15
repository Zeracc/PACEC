import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { NormalizedWebhookEvent } from '@pacec/contracts';
import {
  createRepositories,
  getPrismaClient,
  type Prisma,
} from '@pacec/database';

import { WebhookMetricsService } from './webhook-metrics.service.js';
import { WebhookProcessingService } from './webhook-processing.service.js';

export type WebhookAcceptance = {
  accepted: boolean;
  duplicate: boolean;
  externalEventId: string;
};

@Injectable()
export class WebhookIngestionService {
  constructor(
    private readonly metrics: WebhookMetricsService,
    private readonly processing: WebhookProcessingService,
  ) {}

  async accept(
    externalInstanceId: string,
    event: NormalizedWebhookEvent,
  ): Promise<WebhookAcceptance> {
    if (
      !['uazapi', 'meta_cloud'].includes(event.provider) ||
      (event.providerInstanceId &&
        event.providerInstanceId !== externalInstanceId)
    ) {
      throw new BadRequestException('Webhook instance does not match its URL.');
    }

    const repositories = createRepositories(getPrismaClient());
    const instance =
      await repositories.whatsappInstances.findActiveByProviderExternalId(
        event.provider === 'meta_cloud' ? 'META_CLOUD' : 'UAZAPI',
        externalInstanceId,
      );
    if (!instance) throw new NotFoundException('WhatsApp instance not found.');

    const recorded = await repositories.processedWebhooks.recordIfNew(
      { organizationId: instance.organizationId },
      {
        provider: event.provider,
        externalEventId: event.externalEventId,
        eventType: event.type,
        streamKey:
          event.type === 'message.received' && event.senderPhone
            ? [
                event.provider,
                externalInstanceId,
                event.senderPhone.replace(/\D/g, ''),
              ].join(':')
            : undefined,
        normalizedEvent: this.toJson({
          ...event,
          occurredAt: event.occurredAt.toISOString(),
          rawPayload: undefined,
        }),
        payload:
          event.type === 'unknown' ? this.toJson(event.rawPayload) : undefined,
      },
    );
    if (!recorded.inserted) {
      this.metrics.recordDuplicate(event.provider);
      return {
        accepted: true,
        duplicate: true,
        externalEventId: event.externalEventId,
      };
    }

    this.processing.schedule();
    return {
      accepted: true,
      duplicate: false,
      externalEventId: event.externalEventId,
    };
  }

  private toJson(payload: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(payload)) as Prisma.InputJsonValue;
  }
}

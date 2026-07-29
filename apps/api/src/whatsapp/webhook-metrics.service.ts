import { Injectable } from '@nestjs/common';
import { logger } from '@pacec/logger';

@Injectable()
export class WebhookMetricsService {
  private readonly duplicateEventsByProvider = new Map<string, number>();

  recordDuplicate(provider: string) {
    const count = (this.duplicateEventsByProvider.get(provider) ?? 0) + 1;
    this.duplicateEventsByProvider.set(provider, count);
    logger.info('webhook.duplicate', {
      metric: 'webhook_duplicates_total',
      provider,
      value: count,
    });
  }

  snapshot() {
    return Object.fromEntries(this.duplicateEventsByProvider);
  }
}

import { createHash, timingSafeEqual } from 'node:crypto';

import type {
  CreateCheckoutInput,
  PaymentProvider,
  PaymentWebhookResult,
} from '@pacec/contracts';
import { z } from 'zod';

const webhookSchema = z.object({
  eventId: z.string().min(1).max(255),
  externalPaymentId: z.string().min(1).max(255),
  status: z.enum([
    'PENDING',
    'PAID',
    'FAILED',
    'EXPIRED',
    'CANCELED',
    'REFUNDED',
  ]),
  confirmedAt: z.string().datetime().optional(),
});

export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock';

  constructor(
    private readonly publicAppUrl = 'http://localhost:3000',
    private readonly webhookSecret = 'local-mock-payment-webhook-secret',
  ) {}

  async createCheckout(input: CreateCheckoutInput) {
    const digest = createHash('sha256')
      .update(input.idempotencyKey)
      .digest('hex')
      .slice(0, 24);
    const externalPaymentId = `mock_${digest}`;
    return {
      externalPaymentId,
      checkoutUrl: `${this.publicAppUrl}/pagamento/mock/${externalPaymentId}`,
      expiresAt: input.dueAt,
    };
  }

  async getStatus() {
    return 'PENDING' as const;
  }

  parseWebhook(payload: unknown, signature?: string): PaymentWebhookResult {
    if (!this.safeEqual(signature ?? '', this.webhookSecret)) {
      throw new Error('INVALID_PAYMENT_WEBHOOK_SIGNATURE');
    }
    const parsed = webhookSchema.parse(payload);
    return {
      externalEventId: parsed.eventId,
      externalPaymentId: parsed.externalPaymentId,
      status: parsed.status,
      confirmedAt: parsed.confirmedAt
        ? new Date(parsed.confirmedAt)
        : undefined,
      raw: parsed,
    };
  }

  private safeEqual(left: string, right: string) {
    const leftDigest = createHash('sha256').update(left).digest();
    const rightDigest = createHash('sha256').update(right).digest();
    return timingSafeEqual(leftDigest, rightDigest);
  }
}

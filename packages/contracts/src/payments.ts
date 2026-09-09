export type CreateCheckoutInput = {
  organizationId: string;
  proposalId: string;
  leadId: string;
  serviceId: string;
  amountInCents: number;
  currency: 'BRL';
  customer: {
    name?: string;
    email?: string;
    phone: string;
  };
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
  dueAt: Date;
};

export type CheckoutResult = {
  externalPaymentId: string;
  checkoutUrl: string;
  expiresAt?: Date;
};

export type PaymentStatus =
  'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'CANCELED' | 'REFUNDED';

export type PaymentWebhookResult = {
  externalEventId: string;
  externalPaymentId: string;
  status: PaymentStatus;
  confirmedAt?: Date;
  raw?: Record<string, unknown>;
};

/**
 * Provider-neutral boundary for checkout and webhook/status normalization.
 * A real gateway can replace the mock adapter without changing the process
 * activation rule, which depends only on a persisted PAID event.
 */
export interface PaymentProvider {
  readonly name: string;
  createCheckout(input: CreateCheckoutInput): Promise<CheckoutResult>;
  getStatus(externalPaymentId: string): Promise<PaymentStatus>;
  parseWebhook?(payload: unknown, signature?: string): PaymentWebhookResult;
}

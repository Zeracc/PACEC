export type CreateCheckoutInput = {
  organizationId: string;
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
};

export type CheckoutResult = {
  externalPaymentId: string;
  checkoutUrl: string;
  expiresAt?: Date;
};

export type PaymentStatus =
  'PENDING' | 'PAID' | 'FAILED' | 'EXPIRED' | 'REFUNDED';

/**
 * Provider-neutral boundary for the future payment step. No payment adapter
 * is enabled in the MVP, so qualification and appointments never depend on it.
 */
export interface PaymentProvider {
  createCheckout(input: CreateCheckoutInput): Promise<CheckoutResult>;
  getStatus(externalPaymentId: string): Promise<PaymentStatus>;
}

import { describe, expect, test } from 'bun:test';

import { MockPaymentProvider } from './mock-payment.provider.js';
import { isValidPaymentTransition } from './payments.service.js';

describe('payment transitions', () => {
  test('accepts confirmation and refund while keeping terminal states closed', () => {
    expect(isValidPaymentTransition('PENDING', 'PAID')).toBe(true);
    expect(isValidPaymentTransition('PAID', 'REFUNDED')).toBe(true);
    expect(isValidPaymentTransition('REFUNDED', 'PAID')).toBe(false);
    expect(isValidPaymentTransition('CANCELED', 'PAID')).toBe(false);
  });
});

describe('mock payment provider', () => {
  test('creates stable checkout references and validates webhook signatures', async () => {
    const provider = new MockPaymentProvider(
      'http://localhost:3000',
      'a-valid-webhook-secret',
    );
    const input = {
      organizationId: 'org',
      proposalId: 'proposal',
      leadId: 'lead',
      serviceId: 'service',
      amountInCents: 10_000,
      currency: 'BRL' as const,
      customer: { phone: '+5511999999999' },
      successUrl: 'http://localhost:3000/success',
      cancelUrl: 'http://localhost:3000/cancel',
      idempotencyKey: 'same-key',
      dueAt: new Date('2026-08-10T12:00:00.000Z'),
    };
    const first = await provider.createCheckout(input);
    const second = await provider.createCheckout(input);
    expect(first.externalPaymentId).toBe(second.externalPaymentId);
    expect(() =>
      provider.parseWebhook(
        {
          eventId: 'evt-1',
          externalPaymentId: first.externalPaymentId,
          status: 'PAID',
        },
        'wrong-secret',
      ),
    ).toThrow('INVALID_PAYMENT_WEBHOOK_SIGNATURE');
    expect(
      provider.parseWebhook(
        {
          eventId: 'evt-1',
          externalPaymentId: first.externalPaymentId,
          status: 'PAID',
        },
        'a-valid-webhook-secret',
      ),
    ).toMatchObject({ status: 'PAID', externalEventId: 'evt-1' });
  });
});

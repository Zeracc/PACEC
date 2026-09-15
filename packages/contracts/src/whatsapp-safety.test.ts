import { describe, expect, test } from 'bun:test';

import {
  evaluateMetaOutboundPolicy,
  evaluateWhatsAppOutboundPolicy,
  isInsideWhatsAppServiceWindow,
  qualityCircuitReason,
} from './whatsapp-safety.js';

describe('WhatsApp outbound safety', () => {
  const now = new Date('2026-08-06T15:00:00.000Z');

  test('Meta requires a template at exactly 24 hours and sends nothing without one', () => {
    const context = {
      optedOut: false,
      hasActiveConsent: true,
      automationPaused: false,
      humanAuthored: false,
      circuitClosed: true,
      lastInboundAt: new Date(now.getTime() - 86400000),
      hasTemplate: false,
      now,
    };
    expect(evaluateMetaOutboundPolicy(context)).toEqual({
      action: 'HUMAN_REQUIRED',
      code: 'META_APPROVED_TEMPLATE_REQUIRED',
    });
    expect(
      evaluateMetaOutboundPolicy({ ...context, hasTemplate: true }),
    ).toEqual({ action: 'TEMPLATE' });
    expect(
      evaluateMetaOutboundPolicy({
        ...context,
        lastInboundAt: new Date(now.getTime() - 86399999),
      }),
    ).toEqual({ action: 'FREE_FORM' });
  });

  test('Meta templates do not bypass opt-out, consent or handoff', () => {
    const context = {
      optedOut: false,
      hasActiveConsent: true,
      automationPaused: false,
      humanAuthored: false,
      circuitClosed: true,
      hasTemplate: true,
      now,
    };
    expect(
      evaluateMetaOutboundPolicy({ ...context, optedOut: true }),
    ).toMatchObject({ action: 'BLOCK', code: 'WHATSAPP_CONTACT_OPTED_OUT' });
    expect(
      evaluateMetaOutboundPolicy({ ...context, hasActiveConsent: false }),
    ).toMatchObject({
      action: 'HUMAN_REQUIRED',
      code: 'WHATSAPP_CONSENT_REQUIRED',
    });
    expect(
      evaluateMetaOutboundPolicy({ ...context, automationPaused: true }),
    ).toMatchObject({ action: 'BLOCK', code: 'WHATSAPP_AUTOMATION_PAUSED' });
    expect(
      evaluateMetaOutboundPolicy({
        ...context,
        automationPaused: true,
        humanAuthored: true,
      }),
    ).toEqual({ action: 'TEMPLATE' });
  });

  test('allows an opted-in contact inside the 24 hour window', () => {
    expect(
      evaluateWhatsAppOutboundPolicy({
        circuitState: 'CLOSED',
        hasActiveConsent: true,
        optedOut: false,
        lastInboundAt: new Date('2026-08-05T15:00:00.001Z'),
        now,
      }),
    ).toEqual({ allowed: true });
  });

  test('blocks ordinary messages outside the 24 hour window', () => {
    expect(
      evaluateWhatsAppOutboundPolicy({
        circuitState: 'CLOSED',
        hasActiveConsent: true,
        optedOut: false,
        lastInboundAt: new Date('2026-08-05T14:59:59.999Z'),
        now,
      }),
    ).toEqual({
      allowed: false,
      code: 'WHATSAPP_SERVICE_WINDOW_EXPIRED',
    });
  });

  test('permits only the opt-out confirmation after revocation', () => {
    expect(
      evaluateWhatsAppOutboundPolicy({
        circuitState: 'CLOSED',
        hasActiveConsent: false,
        optedOut: true,
        lastInboundAt: new Date('2026-08-06T14:59:00.000Z'),
        purpose: 'OPT_OUT_CONFIRMATION',
        now,
      }),
    ).toEqual({ allowed: true });
  });

  test('opens on consecutive failures or a poor sampled rate', () => {
    expect(
      qualityCircuitReason({
        consecutiveFailures: 5,
        outboundMessages: 5,
        failedMessages: 5,
        contactedRecipients: 5,
        optedOutRecipients: 0,
      }),
    ).toBe('CONSECUTIVE_DELIVERY_FAILURES');
    expect(
      qualityCircuitReason({
        consecutiveFailures: 0,
        outboundMessages: 20,
        failedMessages: 4,
        contactedRecipients: 20,
        optedOutRecipients: 0,
      }),
    ).toBe('DELIVERY_FAILURE_RATE');
  });

  test('does not accept future inbound timestamps', () => {
    expect(
      isInsideWhatsAppServiceWindow(new Date('2026-08-06T15:00:00.001Z'), now),
    ).toBe(false);
  });
});

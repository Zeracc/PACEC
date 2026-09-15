export const WHATSAPP_SERVICE_WINDOW_HOURS = 24;

/** Meta policy is checked again at dispatch time, including queued human replies. */
export function evaluateMetaOutboundPolicy(input: {
  optedOut: boolean;
  hasActiveConsent: boolean;
  automationPaused: boolean;
  humanAuthored: boolean;
  circuitClosed: boolean;
  lastInboundAt?: Date | null;
  hasTemplate: boolean;
  now?: Date;
}):
  | { action: 'FREE_FORM' | 'TEMPLATE' }
  | { action: 'BLOCK' | 'HUMAN_REQUIRED'; code: string } {
  if (input.optedOut)
    return { action: 'BLOCK', code: 'WHATSAPP_CONTACT_OPTED_OUT' };
  if (input.automationPaused && !input.humanAuthored)
    return { action: 'BLOCK', code: 'WHATSAPP_AUTOMATION_PAUSED' };
  if (!input.hasActiveConsent)
    return { action: 'HUMAN_REQUIRED', code: 'WHATSAPP_CONSENT_REQUIRED' };
  if (!input.circuitClosed)
    return { action: 'HUMAN_REQUIRED', code: 'WHATSAPP_CIRCUIT_OPEN' };
  if (input.hasTemplate) return { action: 'TEMPLATE' };
  if (isInsideWhatsAppServiceWindow(input.lastInboundAt, input.now))
    return { action: 'FREE_FORM' };
  return { action: 'HUMAN_REQUIRED', code: 'META_APPROVED_TEMPLATE_REQUIRED' };
}

export const WHATSAPP_QUALITY_POLICY = {
  lookbackHours: 24,
  cooldownMinutes: 60,
  consecutiveFailureLimit: 5,
  minimumMessageSample: 20,
  failureRateLimit: 0.2,
  minimumRecipientSample: 20,
  optOutRateLimit: 0.1,
} as const;

export type WhatsAppOutboundPolicyPurpose =
  'CUSTOMER_SERVICE' | 'OPT_OUT_CONFIRMATION';

export type WhatsAppOutboundPolicyCode =
  | 'WHATSAPP_CIRCUIT_OPEN'
  | 'WHATSAPP_CIRCUIT_PROBE_BUSY'
  | 'WHATSAPP_CONSENT_REQUIRED'
  | 'WHATSAPP_CONTACT_OPTED_OUT'
  | 'WHATSAPP_SERVICE_WINDOW_EXPIRED';

export type WhatsAppQualitySnapshot = {
  consecutiveFailures: number;
  outboundMessages: number;
  failedMessages: number;
  contactedRecipients: number;
  optedOutRecipients: number;
};

export function isInsideWhatsAppServiceWindow(
  lastInboundAt: Date | null | undefined,
  now = new Date(),
) {
  if (!lastInboundAt) return false;
  const age = now.getTime() - lastInboundAt.getTime();
  return age >= 0 && age < WHATSAPP_SERVICE_WINDOW_HOURS * 60 * 60 * 1_000;
}

export function evaluateWhatsAppOutboundPolicy(input: {
  circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  circuitProbeAvailable?: boolean;
  hasActiveConsent: boolean;
  optedOut: boolean;
  lastInboundAt?: Date | null;
  purpose?: WhatsAppOutboundPolicyPurpose;
  now?: Date;
}): { allowed: true } | { allowed: false; code: WhatsAppOutboundPolicyCode } {
  if (input.circuitState === 'OPEN' && !input.circuitProbeAvailable) {
    return { allowed: false, code: 'WHATSAPP_CIRCUIT_OPEN' };
  }
  if (input.circuitState === 'HALF_OPEN' && !input.circuitProbeAvailable) {
    return { allowed: false, code: 'WHATSAPP_CIRCUIT_PROBE_BUSY' };
  }
  if (
    input.purpose !== 'OPT_OUT_CONFIRMATION' &&
    (!input.hasActiveConsent || input.optedOut)
  ) {
    return {
      allowed: false,
      code: input.optedOut
        ? 'WHATSAPP_CONTACT_OPTED_OUT'
        : 'WHATSAPP_CONSENT_REQUIRED',
    };
  }
  if (!isInsideWhatsAppServiceWindow(input.lastInboundAt, input.now)) {
    return { allowed: false, code: 'WHATSAPP_SERVICE_WINDOW_EXPIRED' };
  }
  return { allowed: true };
}

export function qualityCircuitReason(
  snapshot: WhatsAppQualitySnapshot,
): string | null {
  if (
    snapshot.consecutiveFailures >=
    WHATSAPP_QUALITY_POLICY.consecutiveFailureLimit
  ) {
    return 'CONSECUTIVE_DELIVERY_FAILURES';
  }
  if (
    snapshot.outboundMessages >= WHATSAPP_QUALITY_POLICY.minimumMessageSample &&
    snapshot.failedMessages / snapshot.outboundMessages >=
      WHATSAPP_QUALITY_POLICY.failureRateLimit
  ) {
    return 'DELIVERY_FAILURE_RATE';
  }
  if (
    snapshot.contactedRecipients >=
      WHATSAPP_QUALITY_POLICY.minimumRecipientSample &&
    snapshot.optedOutRecipients / snapshot.contactedRecipients >=
      WHATSAPP_QUALITY_POLICY.optOutRateLimit
  ) {
    return 'OPT_OUT_RATE';
  }
  return null;
}

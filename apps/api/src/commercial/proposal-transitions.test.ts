import { describe, expect, test } from 'bun:test';

import { isValidProposalTransition } from './sales.service.js';

describe('proposal transitions', () => {
  test('allows send, acceptance and payment progression', () => {
    expect(isValidProposalTransition('DRAFT', 'SENT')).toBe(true);
    expect(isValidProposalTransition('SENT', 'AWAITING_PAYMENT')).toBe(true);
    expect(isValidProposalTransition('AWAITING_PAYMENT', 'PAID')).toBe(true);
  });

  test('keeps paid, rejected and canceled proposals terminal', () => {
    expect(isValidProposalTransition('PAID', 'SENT')).toBe(false);
    expect(isValidProposalTransition('REJECTED', 'AWAITING_PAYMENT')).toBe(
      false,
    );
    expect(isValidProposalTransition('CANCELED', 'SENT')).toBe(false);
  });
});

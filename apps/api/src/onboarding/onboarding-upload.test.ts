import { describe, expect, test } from 'bun:test';

import { matchesDocumentSignature } from '../whatsapp/media-storage.service.js';

describe('onboarding upload signatures', () => {
  test('accepts PDF, JPEG and PNG signatures', () => {
    expect(
      matchesDocumentSignature(Buffer.from('%PDF-1.7'), 'application/pdf'),
    ).toBe(true);
    expect(
      matchesDocumentSignature(
        Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
        'image/jpeg',
      ),
    ).toBe(true);
    expect(
      matchesDocumentSignature(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'image/png',
      ),
    ).toBe(true);
  });

  test('rejects extension-only spoofing and unsupported media', () => {
    expect(
      matchesDocumentSignature(Buffer.from('not-a-pdf'), 'application/pdf'),
    ).toBe(false);
    expect(
      matchesDocumentSignature(Buffer.from('%PDF-1.7'), 'text/plain'),
    ).toBe(false);
  });
});

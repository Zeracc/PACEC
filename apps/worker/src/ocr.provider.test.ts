import { describe, expect, test } from 'bun:test';

import { MockOcrProvider } from './ocr.provider.js';

describe('local OCR provider', () => {
  test('returns reviewable identity fields without approving data', async () => {
    const result = await new MockOcrProvider().process({
      organizationId: 'organization',
      documentId: 'document',
      documentType: 'Documento pessoal (RG ou CNH)',
      mimeType: 'image/jpeg',
    });
    expect(result.provider).toBe('local-mock');
    expect(result.confidence).toBe(0);
    expect(result.fields.requiresHumanReview).toBe(true);
  });

  test('uses the address schema for proof of address', async () => {
    const result = await new MockOcrProvider().process({
      organizationId: 'organization',
      documentId: 'document',
      documentType: 'Comprovante de endereço',
      mimeType: 'application/pdf',
    });
    expect(result.fields.documentType).toBe('COMPROVANTE_ENDERECO');
  });
});

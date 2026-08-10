import { afterEach, describe, expect, spyOn, test } from 'bun:test';

import { MockOcrProvider, PaddleOcrProvider } from './ocr.provider.js';

afterEach(() => {
  spyOn(globalThis, 'fetch').mockRestore();
});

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

  test('sends private bytes to the self-hosted PaddleOCR service', async () => {
    const fetchSpy = spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          provider: 'paddleocr',
          text: 'JOÃO DA SILVA\n123.456.789-00',
          confidence: 0.91,
          pages: 1,
          fields: { cpfCandidates: ['123.456.789-00'] },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const result = await new PaddleOcrProvider({
      apiUrl: 'http://ocr:8088/',
      apiToken: 'a-secure-service-token-with-24-chars',
      timeoutMs: 10_000,
    }).process({
      organizationId: 'organization',
      documentId: 'document',
      documentType: 'Documento pessoal',
      mimeType: 'image/jpeg',
      content: new TextEncoder().encode('private-image-bytes'),
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('http://ocr:8088/v1/ocr');
    expect(fetchSpy.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: 'Bearer a-secure-service-token-with-24-chars',
    });
    expect(result).toMatchObject({
      provider: 'paddleocr',
      confidence: 0.91,
      fields: {
        cpfCandidates: ['123.456.789-00'],
        requiresHumanReview: true,
      },
    });
  });
});

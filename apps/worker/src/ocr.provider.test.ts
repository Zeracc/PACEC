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

  test('uses review schemas for other configured document types', async () => {
    const cases = [
      ['Contrato social', 'DOCUMENTO_SOCIETARIO'],
      ['Cartão CNPJ', 'DOCUMENTO_SOCIETARIO'],
      ['Nota fiscal de serviço', 'DOCUMENTO_FISCAL_FINANCEIRO'],
      ['Guia DAS', 'DOCUMENTO_FISCAL_FINANCEIRO'],
      ['Procuração', 'DOCUMENTO_GENERICO'],
    ] as const;

    for (const [documentType, expectedSchema] of cases) {
      const result = await new MockOcrProvider().process({
        organizationId: 'organization',
        documentId: `document-${expectedSchema}`,
        documentType,
        mimeType: 'application/pdf',
      });
      expect(result.fields.documentType).toBe(expectedSchema);
      expect(result.fields.requiresHumanReview).toBe(true);
      expect(result.confidence).toBe(0);
    }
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
      'x-ocr-request-id': 'document',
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

  test('accepts every OCR media format and preserves the configured type', async () => {
    const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(
      (async () =>
        new Response(
          JSON.stringify({
            provider: 'paddleocr',
            text: 'ACME LTDA\n12.345.678/0001-90',
            confidence: 0.88,
            fields: { cnpjCandidates: ['12.345.678/0001-90'] },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as unknown as typeof fetch,
    );
    const provider = new PaddleOcrProvider({
      apiUrl: 'http://ocr:8088',
      apiToken: 'a-secure-service-token-with-24-chars',
      timeoutMs: 10_000,
    });
    const formats = [
      ['image/jpeg', 'contrato-social.jpg'],
      ['image/png', 'cartao-cnpj.png'],
      ['image/webp', 'nota-fiscal.webp'],
      ['application/pdf', 'guia-das.pdf'],
    ] as const;

    for (const [mimeType, originalFileName] of formats) {
      const result = await provider.process({
        organizationId: 'organization',
        documentId: `document-${mimeType}`,
        documentType: 'Contrato social',
        mimeType,
        originalFileName,
        content: new TextEncoder().encode(`private-${mimeType}`),
      });
      expect(result).toMatchObject({
        provider: 'paddleocr',
        confidence: 0.88,
        fields: {
          documentType: 'Contrato social',
          cnpjCandidates: ['12.345.678/0001-90'],
          requiresHumanReview: true,
        },
      });
    }
    expect(fetchSpy).toHaveBeenCalledTimes(formats.length);
  });

  test('classifies processing timeout separately from service unavailability', async () => {
    spyOn(globalThis, 'fetch').mockRejectedValue(
      new DOMException('The operation timed out.', 'TimeoutError'),
    );
    const provider = new PaddleOcrProvider({
      apiUrl: 'http://ocr:8088',
      apiToken: 'a-secure-service-token-with-24-chars',
      timeoutMs: 600_000,
    });

    await expect(
      provider.process({
        organizationId: 'organization',
        documentId: 'slow-document',
        documentType: 'Contrato social',
        mimeType: 'application/pdf',
        content: new TextEncoder().encode('private-pdf'),
      }),
    ).rejects.toMatchObject({
      code: 'PADDLEOCR_TIMEOUT',
      retryable: true,
      message: expect.stringContaining('600000ms'),
    });
  });

  test('keeps network failures classified as service unavailability', async () => {
    spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    const provider = new PaddleOcrProvider({
      apiUrl: 'http://ocr:8088',
      apiToken: 'a-secure-service-token-with-24-chars',
      timeoutMs: 600_000,
    });

    await expect(
      provider.process({
        organizationId: 'organization',
        documentId: 'unavailable-document',
        mimeType: 'image/png',
        content: new TextEncoder().encode('private-image'),
      }),
    ).rejects.toMatchObject({
      code: 'PADDLEOCR_UNAVAILABLE',
      retryable: true,
    });
  });
});

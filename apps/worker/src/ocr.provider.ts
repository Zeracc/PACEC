import type {
  DocumentExtractionResult,
  OcrProvider,
  ProcessDocumentInput,
} from '@pacec/contracts';

/**
 * Deterministic local provider used only to exercise the OCR/review lifecycle.
 * It does not inspect file contents and never invents approved customer data.
 */
export class MockOcrProvider implements OcrProvider {
  readonly name = 'local-mock';

  async process(
    input: ProcessDocumentInput,
  ): Promise<DocumentExtractionResult> {
    const type = input.documentType?.toLocaleLowerCase('pt-BR') ?? '';
    const fields =
      type.includes('endereço') || type.includes('endereco')
        ? {
            documentType: 'COMPROVANTE_ENDERECO',
            street: null,
            number: null,
            city: null,
            state: null,
            postalCode: null,
            requiresHumanReview: true,
          }
        : {
            documentType: type.includes('cnh') ? 'CNH' : 'RG_OU_CNH',
            fullName: null,
            cpf: null,
            documentNumber: null,
            birthDate: null,
            requiresHumanReview: true,
          };
    return {
      provider: this.name,
      text: 'Provider local: preencha ou corrija os campos durante a revisão.',
      fields,
      confidence: 0,
    };
  }
}

type PaddleOcrResponse = {
  provider?: string;
  text?: string;
  confidence?: number | null;
  pages?: number;
  fields?: Record<string, unknown>;
};

export class OcrProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly code: string,
  ) {
    super(message);
  }
}

/** HTTP adapter for the self-hosted PACEC PaddleOCR service. */
export class PaddleOcrProvider implements OcrProvider {
  readonly name = 'paddleocr';

  constructor(
    private readonly options: {
      apiUrl: string;
      apiToken: string;
      timeoutMs: number;
    },
  ) {}

  async process(
    input: ProcessDocumentInput,
  ): Promise<DocumentExtractionResult> {
    if (!input.content?.byteLength) {
      throw new OcrProviderError(
        'OCR document content is unavailable.',
        true,
        'OCR_CONTENT_UNAVAILABLE',
      );
    }
    if (
      !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(
        input.mimeType,
      )
    ) {
      throw new OcrProviderError(
        'The document format is not supported by PaddleOCR.',
        false,
        'OCR_UNSUPPORTED_MEDIA_TYPE',
      );
    }
    const form = new FormData();
    form.set(
      'file',
      new Blob([input.content], { type: input.mimeType }),
      input.originalFileName ??
        `${input.documentId}${this.extension(input.mimeType)}`,
    );
    try {
      const response = await fetch(
        `${this.options.apiUrl.replace(/\/$/, '')}/v1/ocr`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${this.options.apiToken}` },
          body: form,
          signal: AbortSignal.timeout(this.options.timeoutMs),
        },
      );
      const body = (await response
        .json()
        .catch(() => null)) as PaddleOcrResponse | null;
      if (!response.ok) {
        throw new OcrProviderError(
          'PaddleOCR could not process the document.',
          response.status >= 500 || response.status === 429,
          `PADDLEOCR_HTTP_${response.status}`,
        );
      }
      if (!body || typeof body.text !== 'string') {
        throw new OcrProviderError(
          'PaddleOCR returned an invalid response.',
          true,
          'PADDLEOCR_INVALID_RESPONSE',
        );
      }
      return {
        provider: body.provider ?? this.name,
        text: body.text,
        fields: {
          ...(body.fields ?? {}),
          documentType: input.documentType ?? null,
          pages: body.pages ?? 1,
          requiresHumanReview: true,
        },
        confidence:
          typeof body.confidence === 'number' ? body.confidence : undefined,
      };
    } catch (error) {
      if (error instanceof OcrProviderError) throw error;
      throw new OcrProviderError(
        'PaddleOCR service is unavailable.',
        true,
        'PADDLEOCR_UNAVAILABLE',
      );
    }
  }

  private extension(mimeType: string) {
    return (
      (
        {
          'image/jpeg': '.jpg',
          'image/png': '.png',
          'image/webp': '.webp',
          'application/pdf': '.pdf',
        } as Record<string, string>
      )[mimeType] ?? ''
    );
  }
}

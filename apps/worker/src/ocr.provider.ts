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

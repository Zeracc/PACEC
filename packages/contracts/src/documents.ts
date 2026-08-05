export type ProcessDocumentInput = {
  organizationId: string;
  documentId: string;
  mimeType: string;
  storageKey?: string;
  sourceUrl?: string;
};

export type DocumentExtractionResult = {
  provider: string;
  text?: string;
  fields: Record<string, unknown>;
  confidence?: number;
};

/**
 * Provider-neutral boundary for a future OCR adapter. Document intake and
 * human review work without an implementation of this contract.
 */
export interface DocumentProcessor {
  process(input: ProcessDocumentInput): Promise<DocumentExtractionResult>;
}

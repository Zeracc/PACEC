export type ProcessDocumentInput = {
  organizationId: string;
  documentId: string;
  documentType?: string;
  mimeType: string;
  storageKey?: string;
  sourceUrl?: string;
  /** Private document content, supplied only to an in-process OCR adapter. */
  content?: Uint8Array;
  originalFileName?: string;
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

/** Provider-neutral OCR boundary. Results are suggestions until human review. */
export interface OcrProvider extends DocumentProcessor {
  readonly name: string;
}

export type StoreDocumentInput = {
  organizationId: string;
  bytes: Uint8Array;
  mimeType: string;
  originalFileName?: string;
  source: 'WHATSAPP' | 'PANEL';
};

export type StoredDocument = {
  storageKey: string;
  sizeBytes: number;
  sha256: string;
};

/** Private storage boundary. Access is always mediated by an authorized API. */
export interface DocumentStorageProvider {
  readonly name: string;
  store(input: StoreDocumentInput): Promise<StoredDocument>;
  createTemporaryAccessUrl?(
    storageKey: string,
    expiresInSeconds: number,
  ): Promise<string>;
  read?(storageKey: string): Promise<Uint8Array>;
}

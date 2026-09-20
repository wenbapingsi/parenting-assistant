import type {
  DataClassification,
  GenerationProviderDescriptor,
  ProviderMetadata,
} from './index.js';

export const DOCUMENT_INLINE_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png'] as const;
export type DocumentInlineImageMimeType = (typeof DOCUMENT_INLINE_IMAGE_MIME_TYPES)[number];
export const DOCUMENT_INLINE_PDF_MIME_TYPES = ['application/pdf'] as const;
export type DocumentInlinePdfMimeType = (typeof DOCUMENT_INLINE_PDF_MIME_TYPES)[number];
export type DocumentInlineMimeType = DocumentInlineImageMimeType | DocumentInlinePdfMimeType;

export type DocumentParsingSource =
  | Readonly<{
      kind: 'inline_image';
      bytes: Uint8Array;
      mimeType: DocumentInlineImageMimeType;
    }>
  | Readonly<{
      kind: 'inline_pdf';
      bytes: Uint8Array;
      mimeType: DocumentInlinePdfMimeType;
    }>
  | Readonly<{
      kind: 'remote_pdf';
      url: string;
      byteLength: number;
      pageCount: number;
      mimeType: 'application/pdf';
    }>;

export type DocumentTypeSpec = Readonly<{
  id: string;
  description: string;
}>;

export type DocumentStringValueSpec = Readonly<{
  type: 'string';
  maxLength: number;
  allowedValues?: readonly string[];
}>;

export type DocumentNumberValueSpec = Readonly<{
  type: 'number' | 'integer';
  minimum: number;
  maximum: number;
  allowedValues?: readonly number[];
}>;

export type DocumentBooleanValueSpec = Readonly<{
  type: 'boolean';
  allowedValues?: readonly boolean[];
}>;

export type DocumentFieldValueSpec =
  DocumentStringValueSpec | DocumentNumberValueSpec | DocumentBooleanValueSpec;

export type DocumentExtractionFieldSpec = Readonly<{
  key: string;
  description: string;
  value: DocumentFieldValueSpec;
}>;

export type DocumentParsingRequest = Readonly<{
  source: DocumentParsingSource;
  documentTypes: readonly DocumentTypeSpec[];
  fields: readonly DocumentExtractionFieldSpec[];
  classification: DataClassification;
  correlationId: string;
  timeoutMs: number;
  signal?: AbortSignal;
}>;

export type DocumentScalar = string | number | boolean;

export type DocumentEvidence = Readonly<{
  text: string;
  /** Null when a provider cannot attribute an extracted value to one specific page. */
  page: number | null;
  /** Null when a provider task does not expose native coordinates. */
  bbox: readonly [number, number, number, number] | null;
}>;

export type ParsedDocumentType = Readonly<{
  /** One caller-provided document type id, or the reserved value `unknown`. */
  value: string;
  evidence: readonly DocumentEvidence[];
}>;

export type ParsedDocumentField = Readonly<{
  value: DocumentScalar | null;
  evidence: readonly DocumentEvidence[];
}>;

export type DocumentParsingResult = Readonly<{
  documentType: ParsedDocumentType;
  recognizedText: string;
  fields: Readonly<Record<string, ParsedDocumentField>>;
  metadata: ProviderMetadata;
}>;

export type DocumentParsingProviderCapabilities = Readonly<{
  execution: 'cloud';
  inlineMimeTypes: readonly DocumentInlineMimeType[];
  remoteMimeTypes: readonly 'application/pdf'[];
  maxInlineBytes: number;
  maxRemoteBytes: number;
  maxPages: number;
  coordinateSpace: 'normalized-0-1000-top-left' | 'unavailable';
  requiresCredentials: true;
  sourceLeavesDevice: true;
}>;

export interface DocumentParsingProvider {
  readonly provider: string;
  readonly approvedForSensitiveData: boolean;
  readonly descriptor: GenerationProviderDescriptor;
  readonly capabilities: DocumentParsingProviderCapabilities;
  parse(request: DocumentParsingRequest): Promise<DocumentParsingResult>;
}

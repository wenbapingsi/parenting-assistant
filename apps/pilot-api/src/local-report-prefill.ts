import type { ReportReviewField } from '@parenting-assistant/contracts';
import {
  DoclingRawDocumentProvider,
  type RawDocumentMimeType,
} from '@parenting-assistant/providers';
import { analyzeLocalRawDocumentIntake } from './local-document-intake.js';
import {
  localDocumentBusinessSchema,
  type LocalRegisteredDocumentType,
} from './local-document-schema-registry.js';
import { LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS } from './routes/document-input.js';

export type LocalReportPrefillInput = Readonly<{
  documentType: LocalRegisteredDocumentType;
  mimeType: RawDocumentMimeType;
  bytes: Uint8Array<ArrayBuffer>;
  correlationId: string;
  signal: AbortSignal;
}>;

export type LocalReportPrefill = Readonly<{
  outcome: 'matched' | 'type_mismatch' | 'no_fields';
  fields: readonly ReportReviewField[];
}>;

/** Runs inside the key-holding service. The caller owns the decrypted source buffer. */
export async function parseLocalReportPrefill(
  input: LocalReportPrefillInput,
  provider = new DoclingRawDocumentProvider(),
): Promise<LocalReportPrefill> {
  const { bytes, mimeType, correlationId, signal } = input;
  signal.throwIfAborted();
  const result = await provider.parse({
    source:
      mimeType === 'application/pdf'
        ? { kind: 'inline_pdf', mimeType, bytes }
        : { kind: 'inline_image', mimeType, bytes },
    classification: 'family_sensitive',
    correlationId,
    signal,
    timeoutMs: LOCAL_PILOT_ASQ3_OCR_TIMEOUT_MS,
  });
  signal.throwIfAborted();
  const intake = await analyzeLocalRawDocumentIntake({
    result,
    targetDocumentType: 'auto',
    semanticAnalysisConsent: false,
    correlationId,
    signal,
  });
  signal.throwIfAborted();
  if (intake.routing.documentType === 'unknown') return { outcome: 'no_fields', fields: [] };
  if (intake.routing.documentType !== input.documentType) {
    return { outcome: 'type_mismatch', fields: [] };
  }

  const allowed = new Set(
    localDocumentBusinessSchema(input.documentType).fields.map(({ path }) => path),
  );
  const fields: ReportReviewField[] = [];
  for (const field of intake.fields) {
    if (!allowed.has(field.path)) continue;
    // Docling gives no numeric OCR confidence. A unique ASQ observation can still be reviewed.
    const unscoredAsq =
      input.documentType === 'asq3_report' &&
      field.status === 'uncertain' &&
      field.source === 'deterministic' &&
      field.confidence === null;
    if (field.value === null || (field.status !== 'suggested' && !unscoredAsq)) continue;
    const pages = new Set(field.evidence.flatMap(({ page }) => (page === null ? [] : [page])));
    const [page] = pages;
    fields.push({
      path: field.path,
      value: field.value,
      ...(pages.size === 1 && page !== undefined ? { page } : {}),
    });
  }
  return { outcome: fields.length > 0 ? 'matched' : 'no_fields', fields };
}

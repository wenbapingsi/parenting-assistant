import {
  MAX_OCR_CONTENT_CHARACTERS,
  rawDocumentSchema,
  type OcrPoint,
  type OcrResult,
  type OcrWord,
  type GenerationProvider,
  type ProviderMetadata,
  type RawDocument,
  type RawDocumentLocation,
  type RawDocumentTableCell,
  type RawDocumentTableElement,
} from '@parenting-assistant/providers';

import {
  analyzeLocalDocumentEvidence,
  analyzeLocalDocumentOcr,
  type LocalDocumentUnderstandingResult,
} from './local-document-understanding.js';
import {
  mapLocalAsq3OcrResult,
  type LocalAsq3OcrCandidate,
  type LocalAsq3OcrMapping,
  type LocalAsq3OcrSuggestions,
} from './local-asq3-ocr.js';

export const LOCAL_RAW_DOCUMENT_ANALYSIS_VERSION = 'local-raw-document-analysis-v1' as const;

/**
 * The existing ASQ mapper reads at most 4,000 OCR observations. Rejecting a larger projection keeps
 * this compatibility bridge from silently dropping a later table row. Generic document extraction
 * can consume RawDocument directly and is not subject to this ASQ-specific limit.
 */
export const MAX_LOCAL_RAW_DOCUMENT_OCR_OBSERVATIONS = 4_000;

export type LocalRawDocumentEvidenceLine = Readonly<{
  id: string;
  text: string;
  origin: 'text_block' | 'table_caption' | 'table_row';
  sourceElementId: string;
  sourceCellIds: readonly string[];
  /** Zero-based row index from RawDocument; null for non-table-row evidence. */
  row: number | null;
  confidence: number | null;
  locations: readonly RawDocumentLocation[];
}>;

export type LocalRawDocumentAsq3Analysis = Readonly<{
  analysisVersion: typeof LOCAL_RAW_DOCUMENT_ANALYSIS_VERSION;
  sourceEvidenceLineCount: number;
  mapping: LocalAsq3OcrMapping;
  understanding: LocalDocumentUnderstandingResult;
}>;

export type AnalyzeLocalRawDocumentAsq3Input = Readonly<{
  result: unknown;
  generationProvider?: GenerationProvider;
  semanticAnalysisConsent: boolean;
  correlationId: string;
  signal?: AbortSignal;
}>;

export class LocalRawDocumentAnalysisError extends Error {
  constructor() {
    super('Raw document cannot be projected into the local document analysis pipeline');
    this.name = 'LocalRawDocumentAnalysisError';
  }
}

/**
 * Returns transient, source-linked evidence in RawDocument reading order. Table cells are joined
 * only within their declared logical row; the source cell IDs and locations remain attached so a
 * later business-schema mapper never has to infer row membership from plain text.
 */
export function localRawDocumentEvidenceLines(
  value: unknown,
): readonly LocalRawDocumentEvidenceLine[] {
  return evidenceLines(validRawDocument(value));
}

/**
 * Validates the complete provider result before exposing its request-local evidence projection.
 * Business-schema consumers use this form so malformed provider metadata cannot bypass the same
 * boundary used by the existing ASQ bridge.
 */
export function localRawDocumentResultEvidenceLines(
  value: unknown,
): readonly LocalRawDocumentEvidenceLine[] {
  return evidenceLines(validRawDocumentResult(value).document);
}

/**
 * App-internal compatibility bridge for the existing OCR-based ASQ mapper and understanding layer.
 * It is not a provider contract and must not be persisted or exposed through an HTTP response.
 */
export function projectRawDocumentToTransientOcrResult(value: unknown): OcrResult {
  const input = validRawDocumentResult(value);
  return projectParsedDocument(input.document, input.metadata);
}

/**
 * Runs the existing deterministic ASQ mapper and its no-model understanding pass over one
 * RawDocument result. No provider call, database write, or routing side effect occurs here.
 */
export async function mapRawDocumentToLocalAsq3(
  value: unknown,
): Promise<LocalRawDocumentAsq3Analysis> {
  const input = validRawDocumentResult(value);
  const evidence = evidenceLines(input.document);
  const ocrResult = projectParsedDocument(input.document, input.metadata, evidence);
  const mapping = mapLocalAsq3OcrResult(ocrResult);
  const understanding = await analyzeLocalDocumentOcr({
    ocrResult,
    deterministicMapping: mapping,
    semanticAnalysisConsent: false,
    correlationId: input.metadata.correlationId,
  });

  return Object.freeze({
    analysisVersion: LOCAL_RAW_DOCUMENT_ANALYSIS_VERSION,
    sourceEvidenceLineCount: evidence.length,
    mapping,
    understanding,
  });
}

/**
 * Treats uniquely mapped fields from Docling's explicit document/table structure as parser
 * candidates. Docling currently does not expose a stable OCR confidence in its JSON document, so
 * this promotes candidate status without manufacturing a numeric confidence. Candidates remain
 * hidden when neither deterministic structure nor grounded semantic evidence can route the source
 * as an ASQ-3 report.
 */
export async function analyzeLocalRawDocumentAsq3(
  input: AnalyzeLocalRawDocumentAsq3Input,
): Promise<LocalRawDocumentAsq3Analysis> {
  const parsed = validRawDocumentResult(input.result);
  const evidence = evidenceLines(parsed.document);
  const ocrResult = projectParsedDocument(parsed.document, parsed.metadata, evidence);
  const mapping = mapLocalAsq3OcrResult(ocrResult);
  const deterministic = await analyzeLocalDocumentOcr({
    ocrResult,
    deterministicMapping: mapping,
    semanticAnalysisConsent: false,
    correlationId: input.correlationId,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  const understanding = await analyzeLocalDocumentEvidence({
    ocrResult,
    baseline: Object.freeze({
      documentType: deterministic.routing.documentType,
      confidence: deterministic.routing.confidence,
      suggestions: parserSuggestions(mapping.suggestions),
      source: 'document_parser' as const,
    }),
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent,
    correlationId: input.correlationId,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return Object.freeze({
    analysisVersion: LOCAL_RAW_DOCUMENT_ANALYSIS_VERSION,
    sourceEvidenceLineCount: evidence.length,
    mapping,
    understanding,
  });
}

function parserSuggestions(suggestions: LocalAsq3OcrSuggestions): LocalAsq3OcrSuggestions {
  return Object.freeze({
    questionnaireIntervalMonths: parserCandidate(suggestions.questionnaireIntervalMonths),
    assessmentDate: parserCandidate(suggestions.assessmentDate),
    domains: Object.freeze({
      communication: parserDomain(suggestions.domains.communication),
      grossMotor: parserDomain(suggestions.domains.grossMotor),
      fineMotor: parserDomain(suggestions.domains.fineMotor),
      problemSolving: parserDomain(suggestions.domains.problemSolving),
      personalSocial: parserDomain(suggestions.domains.personalSocial),
    }),
  });
}

function parserDomain(
  domain: LocalAsq3OcrSuggestions['domains']['communication'],
): LocalAsq3OcrSuggestions['domains']['communication'] {
  return Object.freeze({
    score: parserCandidate(domain.score),
    result: parserCandidate(domain.result),
  });
}

function parserCandidate<T extends string | number>(
  candidate: LocalAsq3OcrCandidate<T>,
): LocalAsq3OcrCandidate<T> {
  return candidate.status === 'uncertain' && candidate.value !== undefined
    ? Object.freeze({ ...candidate, status: 'suggested' as const })
    : candidate;
}

/** Accepts a document already validated by RawDocument v1 at the client intake boundary. */
export function projectClientOcrDocument(document: RawDocument, correlationId: string): OcrResult {
  const projected = projectParsedDocument(document, {
    provider: 'client-ocr',
    model: 'client-supplied',
    version: document.schemaVersion,
    region: 'client',
    retention: 'request-only',
    latencyMs: 0,
    correlationId,
  });
  // Clients may provide full text but locate only some lines. Keep their layout evidence first;
  // complementary text has no measured confidence or page coordinates.
  const locatedTexts = new Set(projected.words.map(({ text }) => text));
  const textLines = projected.text ? [projected.text] : [];
  let observationCount = projected.words.length;
  let characterCount = projected.text.length;
  for (const [rawLine] of document.text.matchAll(/[^\r\n]+/gu)) {
    const line = normalizedEvidenceText(rawLine);
    if (!line || locatedTexts.has(line)) continue;
    observationCount++;
    characterCount += (textLines.length ? 1 : 0) + line.length;
    if (
      observationCount > MAX_LOCAL_RAW_DOCUMENT_OCR_OBSERVATIONS ||
      characterCount > MAX_OCR_CONTENT_CHARACTERS
    ) {
      throw new LocalRawDocumentAnalysisError();
    }
    textLines.push(line);
  }
  return Object.freeze({ ...projected, text: textLines.join('\n') });
}

function projectParsedDocument(
  document: RawDocument,
  metadata: ProviderMetadata,
  evidence = evidenceLines(document),
): OcrResult {
  const text = evidence.map((line) => line.text).join('\n');
  if (text.length > MAX_OCR_CONTENT_CHARACTERS) throw new LocalRawDocumentAnalysisError();

  const words: OcrWord[] = [];
  for (const line of evidence) {
    if (line.origin === 'table_row') {
      // This row observation is the lossless association fallback when individual cells have no
      // usable geometry. Its empty polygon is intentional; geometry is never manufactured.
      appendWord(
        words,
        freezeWord({
          text: line.text,
          polygon: Object.freeze([]),
          page: commonPage(line.locations),
          confidence: percentageConfidence(line.confidence),
        }),
      );
      continue;
    }
    appendLocatedWords(words, line.text, line.confidence, line.locations);
  }

  // Keep every non-empty table cell as its own observation as well. Exact cell boxes are therefore
  // available to the existing geometry-based row reconstruction; the explicit row observation
  // above remains authoritative when boxes are missing or incomplete.
  for (const element of document.elements) {
    if (element.kind !== 'table') continue;
    for (const cell of orderedCells(element)) {
      const textValue = normalizedEvidenceText(cell.text);
      if (textValue.length === 0) continue;
      appendLocatedWords(words, textValue, cell.confidence, cell.locations);
    }
  }

  if (words.length > MAX_LOCAL_RAW_DOCUMENT_OCR_OBSERVATIONS) {
    throw new LocalRawDocumentAnalysisError();
  }

  return Object.freeze({
    text,
    words: Object.freeze(words),
    metadata: freezeProviderMetadata(metadata),
  });
}

function evidenceLines(document: RawDocument): readonly LocalRawDocumentEvidenceLine[] {
  const lines: LocalRawDocumentEvidenceLine[] = [];
  // Each nonempty block or visible cell contributes one separator, except the first.
  let remaining = MAX_OCR_CONTENT_CHARACTERS + 1;
  function reserveText(text: string, occurrences = 1): void {
    remaining -= (text.length + 1) * occurrences;
    if (remaining < 0) throw new LocalRawDocumentAnalysisError();
  }
  for (const element of document.elements) {
    if (element.kind === 'text') {
      const text = normalizedEvidenceText(element.text);
      if (text.length === 0) continue;
      reserveText(text);
      appendEvidenceLine(
        lines,
        freezeEvidenceLine({
          id: element.id,
          text,
          origin: 'text_block',
          sourceElementId: element.id,
          sourceCellIds: [],
          row: null,
          confidence: element.confidence,
          locations: element.locations,
        }),
      );
      continue;
    }

    if (element.caption !== null) {
      const caption = normalizedEvidenceText(element.caption);
      if (caption.length > 0) {
        reserveText(caption);
        appendEvidenceLine(
          lines,
          freezeEvidenceLine({
            id: `${element.id}-caption`,
            text: caption,
            origin: 'table_caption',
            sourceElementId: element.id,
            sourceCellIds: [],
            row: null,
            confidence: null,
            locations: element.locations,
          }),
        );
      }
    }
    for (const line of tableRowEvidence(element, reserveText)) appendEvidenceLine(lines, line);
  }
  return Object.freeze(lines);
}

function tableRowEvidence(
  table: RawDocumentTableElement,
  reserveText: (text: string, occurrences: number) => void,
): readonly LocalRawDocumentEvidenceLine[] {
  const lines: LocalRawDocumentEvidenceLine[] = [];
  const cellsByRow = new Map<number, { cell: RawDocumentTableCell; text: string }[]>();
  let membershipCount = 0;
  for (const cell of orderedCells(table)) {
    const text = normalizedEvidenceText(cell.text);
    if (!text) continue;
    reserveText(text, cell.rowSpan);
    const entry = { cell, text };
    for (let row = cell.row; row < cell.row + cell.rowSpan; row += 1) {
      membershipCount += 1;
      if (membershipCount > MAX_LOCAL_RAW_DOCUMENT_OCR_OBSERVATIONS) {
        throw new LocalRawDocumentAnalysisError();
      }
      const cells = cellsByRow.get(row) ?? [];
      cells.push(entry);
      cellsByRow.set(row, cells);
    }
  }

  for (const [row, rowCells] of [...cellsByRow.entries()].sort(([left], [right]) => left - right)) {
    const visibleCells = rowCells.sort(
      ({ cell: left }, { cell: right }) =>
        left.column - right.column || left.id.localeCompare(right.id),
    );

    appendEvidenceLine(
      lines,
      freezeEvidenceLine({
        id: `${table.id}-row-${String(row + 1).padStart(4, '0')}`,
        text: visibleCells.map(({ text }) => text).join(' '),
        origin: 'table_row',
        sourceElementId: table.id,
        sourceCellIds: visibleCells.map(({ cell }) => cell.id),
        row,
        confidence: aggregateConfidence(visibleCells.map(({ cell }) => cell.confidence)),
        locations: mergedLocations(visibleCells.flatMap(({ cell }) => cell.locations)),
      }),
    );
  }
  return Object.freeze(lines);
}

function orderedCells(table: RawDocumentTableElement): readonly RawDocumentTableCell[] {
  return Object.freeze(
    table.cells
      .map((cell, sourceIndex) => Object.freeze({ cell, sourceIndex }))
      .sort(
        (left, right) =>
          left.cell.row - right.cell.row ||
          left.cell.column - right.cell.column ||
          left.sourceIndex - right.sourceIndex,
      )
      .map(({ cell }) => cell),
  );
}

function appendLocatedWords(
  target: OcrWord[],
  text: string,
  confidence: number | null,
  locations: readonly RawDocumentLocation[],
): void {
  const percentage = percentageConfidence(confidence);
  if (locations.length === 0) {
    appendWord(
      target,
      freezeWord({ text, polygon: Object.freeze([]), page: undefined, confidence: percentage }),
    );
    return;
  }
  for (const location of locations) {
    appendWord(
      target,
      freezeWord({
        text,
        polygon: polygonFromLocation(location),
        page: location.page,
        confidence: percentage,
      }),
    );
  }
}

function appendWord(target: OcrWord[], word: OcrWord): void {
  if (target.length >= MAX_LOCAL_RAW_DOCUMENT_OCR_OBSERVATIONS) {
    throw new LocalRawDocumentAnalysisError();
  }
  target.push(word);
}

function appendEvidenceLine(
  target: LocalRawDocumentEvidenceLine[],
  line: LocalRawDocumentEvidenceLine,
): void {
  if (target.length >= MAX_LOCAL_RAW_DOCUMENT_OCR_OBSERVATIONS) {
    throw new LocalRawDocumentAnalysisError();
  }
  target.push(line);
}

function polygonFromLocation(location: RawDocumentLocation): readonly OcrPoint[] {
  const [left, top, right, bottom] = location.bbox;
  return Object.freeze([
    Object.freeze({ x: left, y: top }),
    Object.freeze({ x: right, y: top }),
    Object.freeze({ x: right, y: bottom }),
    Object.freeze({ x: left, y: bottom }),
  ]);
}

function freezeWord(
  input: Readonly<{
    text: string;
    polygon: readonly OcrPoint[];
    page: number | undefined;
    confidence: number | undefined;
  }>,
): OcrWord {
  return Object.freeze({
    text: input.text,
    polygon: input.polygon,
    ...(input.page === undefined ? {} : { page: input.page }),
    ...(input.confidence === undefined ? {} : { confidence: input.confidence }),
  });
}

function percentageConfidence(value: number | null): number | undefined {
  return value === null ? undefined : Math.round(value * 10_000) / 100;
}

function aggregateConfidence(values: readonly (number | null)[]): number | null {
  if (values.length === 0 || values.some((value) => value === null)) return null;
  return Math.min(...(values as readonly number[]));
}

function commonPage(locations: readonly RawDocumentLocation[]): number | undefined {
  if (locations.length === 0) return undefined;
  const pages = new Set(locations.map(({ page }) => page));
  return pages.size === 1 ? locations[0]?.page : undefined;
}

function mergedLocations(source: readonly RawDocumentLocation[]): readonly RawDocumentLocation[] {
  const result: RawDocumentLocation[] = [];
  const seen = new Set<string>();
  for (const location of source) {
    const key = `${location.page}:${location.bbox.join(':')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(freezeLocation(location));
  }
  return Object.freeze(result);
}

function freezeEvidenceLine(
  input: Omit<LocalRawDocumentEvidenceLine, 'sourceCellIds' | 'locations'> &
    Readonly<{
      sourceCellIds: readonly string[];
      locations: readonly RawDocumentLocation[];
    }>,
): LocalRawDocumentEvidenceLine {
  return Object.freeze({
    ...input,
    sourceCellIds: Object.freeze([...input.sourceCellIds]),
    locations: Object.freeze(input.locations.map(freezeLocation)),
  });
}

function freezeLocation(location: RawDocumentLocation): RawDocumentLocation {
  return Object.freeze({
    page: location.page,
    bbox: Object.freeze([
      location.bbox[0],
      location.bbox[1],
      location.bbox[2],
      location.bbox[3],
    ] as const),
  });
}

function normalizedEvidenceText(value: string): string {
  return [...value]
    .map((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 0x1f || codePoint === 0x7f ? ' ' : character;
    })
    .join('')
    .normalize('NFKC')
    .replace(/\s+/gu, ' ')
    .trim();
}

function validRawDocument(value: unknown): RawDocument {
  const parsed = rawDocumentSchema.safeParse(value);
  if (!parsed.success) throw new LocalRawDocumentAnalysisError();
  return parsed.data;
}

function validRawDocumentResult(
  value: unknown,
): Readonly<{ document: RawDocument; metadata: ProviderMetadata }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalRawDocumentAnalysisError();
  }
  const document = validRawDocument(Reflect.get(value, 'document'));
  const metadata: unknown = Reflect.get(value, 'metadata');
  if (!isProviderMetadata(metadata)) throw new LocalRawDocumentAnalysisError();
  return Object.freeze({ document, metadata });
}

function freezeProviderMetadata(metadata: ProviderMetadata): ProviderMetadata {
  return Object.freeze({
    provider: metadata.provider,
    model: metadata.model,
    version: metadata.version,
    region: metadata.region,
    retention: metadata.retention,
    latencyMs: metadata.latencyMs,
    correlationId: metadata.correlationId,
    ...(metadata.inputUnits === undefined ? {} : { inputUnits: metadata.inputUnits }),
    ...(metadata.outputUnits === undefined ? {} : { outputUnits: metadata.outputUnits }),
    ...(metadata.upstreamRequestId === undefined
      ? {}
      : { upstreamRequestId: metadata.upstreamRequestId }),
  });
}

function isProviderMetadata(value: unknown): value is ProviderMetadata {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Readonly<Record<string, unknown>>;
  const requiredStrings = ['provider', 'model', 'version', 'region', 'retention', 'correlationId'];
  if (
    requiredStrings.some((key) => {
      const candidate = record[key];
      return typeof candidate !== 'string' || candidate.length === 0;
    }) ||
    typeof record['latencyMs'] !== 'number' ||
    !Number.isFinite(record['latencyMs']) ||
    record['latencyMs'] < 0
  ) {
    return false;
  }
  for (const key of ['inputUnits', 'outputUnits'] as const) {
    const candidate = record[key];
    if (
      candidate !== undefined &&
      (typeof candidate !== 'number' || !Number.isFinite(candidate) || candidate < 0)
    ) {
      return false;
    }
  }
  const correlationId = record['correlationId'];
  if (
    typeof correlationId !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(correlationId)
  ) {
    return false;
  }
  return (
    record['upstreamRequestId'] === undefined || typeof record['upstreamRequestId'] === 'string'
  );
}

import {
  LOCAL_PILOT_ASQ3_INTERVAL_MONTHS,
  type LocalPilotAsq3Domain,
  type LocalPilotAsq3IntervalMonths,
  type LocalPilotAsq3ResultZone,
} from '@parenting-assistant/db';
import {
  type DocumentEvidence,
  type DocumentExtractionFieldSpec,
  type DocumentParsingProvider,
  type DocumentParsingResult,
  type GenerationProvider,
  type OcrResult,
} from '@parenting-assistant/providers';

import type {
  LocalAsq3OcrCandidate,
  LocalAsq3OcrLocation,
  LocalAsq3OcrSuggestions,
} from './local-asq3-ocr.js';
import {
  LOCAL_DOCUMENT_ASQ3_FIELD_PATHS,
  LOCAL_DOCUMENT_UNDERSTANDING_SEMANTIC_ROUTE_CONFIDENCE,
  analyzeLocalDocumentEvidence,
  type LocalDocumentAsq3FieldPath,
  type LocalDocumentAnalysisBaseline,
  type LocalDocumentUnderstandingResult,
} from './local-document-understanding.js';

export const LOCAL_ASQ3_DOCUMENT_PARSER_TIMEOUT_MS = 90_000;

export const LOCAL_ASQ3_DOCUMENT_TYPE_SPECS = Object.freeze([
  Object.freeze({
    id: 'asq3_report',
    description:
      'ASQ-3 年龄与发育进程问卷的信息汇总或评分报告，通常包含月龄阶段、完成日期以及沟通、粗大动作、精细动作、解决问题、个人-社会五个能区。',
  }),
] as const);

const RESULT_ZONE_VALUES = Object.freeze([
  'on_schedule',
  'above_cutoff',
  'monitoring',
  'below_cutoff',
] as const satisfies readonly LocalPilotAsq3ResultZone[]);

const ASQ3_DOMAINS = Object.freeze([
  'communication',
  'grossMotor',
  'fineMotor',
  'problemSolving',
  'personalSocial',
] as const satisfies readonly LocalPilotAsq3Domain[]);

const DOMAIN_DESCRIPTIONS = Object.freeze({
  communication: '沟通、交流、语言理解或语言表达',
  grossMotor: '粗大动作、大运动或身体移动',
  fineMotor: '精细动作、手部动作或手眼协调',
  problemSolving: '解决问题、认知或学习',
  personalSocial: '个人-社会、个人社会、自理或社会互动',
} as const satisfies Readonly<Record<LocalPilotAsq3Domain, string>>);

export const LOCAL_ASQ3_DOCUMENT_FIELD_SPECS: readonly DocumentExtractionFieldSpec[] =
  Object.freeze([
    Object.freeze({
      key: 'questionnaireIntervalMonths',
      description: 'ASQ-3 报告标题中明确印刷的问卷月龄数字；不得根据日期计算。',
      value: Object.freeze({
        type: 'integer' as const,
        minimum: 2,
        maximum: 60,
        allowedValues: LOCAL_PILOT_ASQ3_INTERVAL_MONTHS,
      }),
    }),
    Object.freeze({
      key: 'assessmentDate',
      description: 'ASQ-3 报告中明确印刷的完成问卷日期；不得使用出生日期。',
      value: Object.freeze({ type: 'string' as const, maxLength: 10 }),
    }),
    ...ASQ3_DOMAINS.flatMap((domain) => [
      Object.freeze({
        key: `domains.${domain}.score`,
        description: `ASQ-3 表格中${DOMAIN_DESCRIPTIONS[domain]}能区对应行明确印刷的得分。`,
        value: Object.freeze({ type: 'integer' as const, minimum: 0, maximum: 60 }),
      }),
      Object.freeze({
        key: `domains.${domain}.result`,
        description: `ASQ-3 表格中${DOMAIN_DESCRIPTIONS[domain]}能区对应行明确印刷的结果原文；不得根据分数推导。`,
        value: Object.freeze({
          type: 'string' as const,
          maxLength: 32,
          allowedValues: RESULT_ZONE_VALUES,
        }),
      }),
    ]),
  ] satisfies readonly DocumentExtractionFieldSpec[]);

export type LocalAsq3DocumentParserInput = Readonly<{
  provider: DocumentParsingProvider;
  bytes: Uint8Array;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  correlationId: string;
  generationProvider?: GenerationProvider;
  semanticAnalysisConsent?: boolean;
  signal?: AbortSignal;
}>;

export type LocalAsq3DocumentParserResult = Readonly<{
  recognizedLineCount: number;
  understanding: LocalDocumentUnderstandingResult;
}>;

type AnyAsq3Value = string | number;
type AnyCandidate = LocalAsq3OcrCandidate<AnyAsq3Value>;

const CORRELATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const MAX_EVIDENCE_ITEMS = 4;
const MAX_RETURNED_LOCATIONS = 3;
const MAX_ASQ3_TITLE_LINE_LENGTH = 256;
const MAX_ASQ3_TITLE_WINDOW_LINES = 3;
const MAX_ASQ3_TITLE_WINDOW_LENGTH = MAX_ASQ3_TITLE_LINE_LENGTH * MAX_ASQ3_TITLE_WINDOW_LINES;
const MIN_ASQ3_STRUCTURE_DOMAIN_SCORES = 3;

const RESULT_ZONE_PATTERNS = Object.freeze({
  on_schedule:
    /(?:on[\s_-]*schedule|符合(?:该?阶段)?预期|发展(?:合乎进度|符合预期|正常)|合乎进度|正常区|白区)/iu,
  above_cutoff: /(?:above(?:\s+the)?\s+cutoff|高于(?:临界值|界值))/iu,
  monitoring:
    /(?:monitor(?:ing)?(?:\s+zone)?|监测区|关注区|灰区|需要(?:提供学习活动并)?(?:进行)?监测|需要关注|接近(?:临界值|界值)|临界区)/iu,
  below_cutoff:
    /(?:below(?:\s+the)?\s+cutoff|低于(?:临界值|界值)|转介区|黑区|需要进一步评估|建议进一步评估)/iu,
} as const satisfies Readonly<Record<LocalPilotAsq3ResultZone, RegExp>>);
const ASQ3_TITLE_PATTERN =
  /(?:^|[^A-Z0-9])ASQ\s*[\u002D\u2010-\u2015\u2212\uFE63\uFF0D]?\s*3(?=$|[^A-Z0-9])/iu;
const ASQ3_SUMMARY_PATTERN =
  /(?:信息\s*汇总|评测\s*(?:汇总|报告)?|评分\s*(?:汇总|报告)?|summary|assessment\s+report)/iu;

/**
 * Sends one source file to a configured document parser and translates its code-owned ASQ-3 fields into
 * the existing preview-only understanding contract. This bridge has no persistence or fallback.
 */
export async function parseLocalAsq3Document(
  input: LocalAsq3DocumentParserInput,
): Promise<LocalAsq3DocumentParserResult> {
  assertInput(input);
  const parsed = await input.provider.parse({
    source:
      input.mimeType === 'application/pdf'
        ? Object.freeze({
            kind: 'inline_pdf' as const,
            bytes: input.bytes,
            mimeType: input.mimeType,
          })
        : Object.freeze({
            kind: 'inline_image' as const,
            bytes: input.bytes,
            mimeType: input.mimeType,
          }),
    documentTypes: LOCAL_ASQ3_DOCUMENT_TYPE_SPECS,
    fields: LOCAL_ASQ3_DOCUMENT_FIELD_SPECS,
    classification: 'family_sensitive',
    correlationId: input.correlationId,
    timeoutMs: LOCAL_ASQ3_DOCUMENT_PARSER_TIMEOUT_MS,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });

  const recognizedLineCount = countRecognizedLines(parsed.recognizedText);
  const expectedEvidencePage = input.mimeType === 'application/pdf' ? null : 1;
  const routedAsq3 = isGroundedAsq3Document(parsed, expectedEvidencePage);
  const candidates = {} as Record<LocalDocumentAsq3FieldPath, AnyCandidate>;

  for (const field of LOCAL_DOCUMENT_ASQ3_FIELD_PATHS) {
    // Keep every independently validated field latent even if Qwen could not initially prove the
    // document type. A later grounded semantic route may safely unlock those parser candidates.
    candidates[field] = candidateFromParser(parsed, field, expectedEvidencePage);
  }

  const baseline: LocalDocumentAnalysisBaseline = Object.freeze({
    documentType: routedAsq3 ? ('asq3_report' as const) : ('unknown' as const),
    confidence: routedAsq3 ? LOCAL_DOCUMENT_UNDERSTANDING_SEMANTIC_ROUTE_CONFIDENCE : 0,
    suggestions: suggestionsFromCandidates(candidates),
    source: 'document_parser' as const,
  });
  const understanding = await analyzeLocalDocumentEvidence({
    ocrResult: textOnlyOcrResult(parsed),
    baseline,
    ...(input.generationProvider === undefined
      ? {}
      : { generationProvider: input.generationProvider }),
    semanticAnalysisConsent: input.semanticAnalysisConsent === true,
    correlationId: semanticCorrelationId(input.correlationId),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });

  return Object.freeze({ recognizedLineCount, understanding });
}

function assertInput(input: LocalAsq3DocumentParserInput): void {
  if (
    !(input.bytes instanceof Uint8Array) ||
    input.bytes.byteLength === 0 ||
    (input.mimeType !== 'application/pdf' &&
      input.mimeType !== 'image/jpeg' &&
      input.mimeType !== 'image/png') ||
    typeof input.correlationId !== 'string' ||
    !CORRELATION_ID_PATTERN.test(input.correlationId) ||
    (input.semanticAnalysisConsent !== undefined &&
      typeof input.semanticAnalysisConsent !== 'boolean')
  ) {
    throw new TypeError('Local ASQ-3 document parser input is invalid');
  }
}

function textOnlyOcrResult(parsed: DocumentParsingResult): OcrResult {
  return Object.freeze({
    text: parsed.recognizedText,
    words: Object.freeze([]),
    metadata: parsed.metadata,
  });
}

function semanticCorrelationId(parserCorrelationId: string): string {
  return `understanding-${parserCorrelationId}`.slice(0, 128);
}

function isGroundedAsq3Document(
  result: DocumentParsingResult,
  expectedEvidencePage: 1 | null,
): boolean {
  if (
    result.documentType.value === 'asq3_report' &&
    groundedEvidence(result.documentType.evidence, result.recognizedText, expectedEvidencePage) !==
      undefined
  ) {
    return true;
  }
  return (
    hasRecognizedAsq3SummaryTitle(result.recognizedText) ||
    hasGroundedAsq3Structure(result, expectedEvidencePage)
  );
}

function hasRecognizedAsq3SummaryTitle(recognizedText: string): boolean {
  const lines = recognizedText
    .split(/\r\n?|\n/gu)
    .map((line) => normalizeEvidenceText(line))
    .filter((line) => line.length > 0);
  for (let start = 0; start < lines.length; start += 1) {
    let window = '';
    for (let offset = 0; offset < MAX_ASQ3_TITLE_WINDOW_LINES; offset += 1) {
      const line = lines[start + offset];
      if (line === undefined || line.length > MAX_ASQ3_TITLE_LINE_LENGTH) break;
      window = window.length === 0 ? line : `${window} ${line}`;
      if (window.length > MAX_ASQ3_TITLE_WINDOW_LENGTH) break;
      if (ASQ3_TITLE_PATTERN.test(window) && ASQ3_SUMMARY_PATTERN.test(window)) return true;
    }
  }
  return false;
}

function hasGroundedAsq3Structure(
  result: DocumentParsingResult,
  expectedEvidencePage: 1 | null,
): boolean {
  const hasAnchor = (['questionnaireIntervalMonths', 'assessmentDate'] as const).some(
    (field) => candidateFromParser(result, field, expectedEvidencePage).status === 'suggested',
  );
  if (!hasAnchor) return false;

  let groundedDomainScores = 0;
  for (const domain of ASQ3_DOMAINS) {
    const field = `domains.${domain}.score` as const;
    if (candidateFromParser(result, field, expectedEvidencePage).status === 'suggested') {
      groundedDomainScores += 1;
      if (groundedDomainScores >= MIN_ASQ3_STRUCTURE_DOMAIN_SCORES) return true;
    }
  }
  return false;
}

function candidateFromParser(
  result: DocumentParsingResult,
  field: LocalDocumentAsq3FieldPath,
  expectedEvidencePage: 1 | null,
): AnyCandidate {
  const parsedField = result.fields[field];
  if (parsedField === undefined || !validFieldValue(field, parsedField.value)) {
    return missingCandidate();
  }
  const evidence = groundedEvidence(
    parsedField.evidence,
    result.recognizedText,
    expectedEvidencePage,
  );
  if (evidence === undefined || !literalAppears(field, parsedField.value, evidence)) {
    return missingCandidate();
  }
  return Object.freeze({
    status: 'suggested' as const,
    value: parsedField.value,
    confidence: null,
    locations: locationsFromEvidence(evidence),
  });
}

function validFieldValue(field: LocalDocumentAsq3FieldPath, value: unknown): value is AnyAsq3Value {
  if (field === 'questionnaireIntervalMonths') {
    return (
      typeof value === 'number' &&
      Number.isInteger(value) &&
      LOCAL_PILOT_ASQ3_INTERVAL_MONTHS.some((month) => month === value)
    );
  }
  if (field === 'assessmentDate') return typeof value === 'string' && validDate(value);
  if (field.endsWith('.score')) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 60;
  }
  return typeof value === 'string' && RESULT_ZONE_VALUES.some((resultZone) => resultZone === value);
}

function groundedEvidence(
  value: unknown,
  recognizedText: string,
  expectedPage: 1 | null,
): readonly DocumentEvidence[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_EVIDENCE_ITEMS) {
    return undefined;
  }
  const searchable = normalizeEvidenceText(recognizedText);
  const result: DocumentEvidence[] = [];
  for (const candidate of value) {
    if (
      typeof candidate !== 'object' ||
      candidate === null ||
      Array.isArray(candidate) ||
      typeof Reflect.get(candidate, 'text') !== 'string' ||
      (Reflect.get(candidate, 'text') as string).trim().length === 0 ||
      Reflect.get(candidate, 'page') !== expectedPage ||
      Reflect.get(candidate, 'bbox') !== null
    ) {
      return undefined;
    }
    const text = Reflect.get(candidate, 'text') as string;
    if (!searchable.includes(normalizeEvidenceText(text))) return undefined;
    result.push(Object.freeze({ text, page: expectedPage, bbox: null }));
  }
  return Object.freeze(result);
}

function literalAppears(
  field: LocalDocumentAsq3FieldPath,
  value: AnyAsq3Value,
  evidence: readonly DocumentEvidence[],
): boolean {
  const text = evidence.map((item) => item.text).join('\n');
  if (field === 'assessmentDate') return typeof value === 'string' && containsDate(text, value);
  if (field.endsWith('.result')) {
    return (
      typeof value === 'string' &&
      RESULT_ZONE_VALUES.some((resultZone) => resultZone === value) &&
      RESULT_ZONE_PATTERNS[value as LocalPilotAsq3ResultZone].test(text)
    );
  }
  return typeof value === 'number' && numericTokens(text).some((token) => token === value);
}

function numericTokens(text: string): readonly number[] {
  return [...text.matchAll(/(?:^|[^0-9.])(\d{1,4}(?:\.\d{1,4})?)(?=$|[^0-9.])/gu)]
    .map((match) => Number(match[1]))
    .filter(Number.isFinite);
}

function containsDate(text: string, expected: string): boolean {
  const expectedDate = canonicalDate(expected);
  if (expectedDate === undefined) return false;
  const pattern = /(\d{4})\s*(?:年|[-/.])\s*(\d{1,2})\s*(?:月|[-/.])\s*(\d{1,2})\s*日?/gu;
  for (const match of text.matchAll(pattern)) {
    const candidate = canonicalDate(`${match[1]}-${match[2]}-${match[3]}`);
    if (candidate === expectedDate) return true;
  }
  return false;
}

function validDate(value: string): boolean {
  return canonicalDate(value) === value;
}

function canonicalDate(value: string): string | undefined {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(value);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function locationsFromEvidence(
  evidence: readonly DocumentEvidence[],
): readonly LocalAsq3OcrLocation[] {
  const pages = [...new Set(evidence.map(({ page }) => page))].slice(0, MAX_RETURNED_LOCATIONS);
  return Object.freeze(pages.map((page) => Object.freeze({ page })));
}

function missingCandidate(): AnyCandidate {
  return Object.freeze({
    status: 'missing' as const,
    confidence: null,
    locations: Object.freeze([]),
  });
}

function suggestionsFromCandidates(
  candidates: Record<LocalDocumentAsq3FieldPath, AnyCandidate>,
): LocalAsq3OcrSuggestions {
  const domains = {} as Record<
    LocalPilotAsq3Domain,
    Readonly<{
      score: LocalAsq3OcrCandidate<number>;
      result: LocalAsq3OcrCandidate<LocalPilotAsq3ResultZone>;
    }>
  >;
  for (const domain of ASQ3_DOMAINS) {
    domains[domain] = Object.freeze({
      score: candidates[`domains.${domain}.score`] as LocalAsq3OcrCandidate<number>,
      result: candidates[
        `domains.${domain}.result`
      ] as LocalAsq3OcrCandidate<LocalPilotAsq3ResultZone>,
    });
  }
  return Object.freeze({
    questionnaireIntervalMonths:
      candidates.questionnaireIntervalMonths as LocalAsq3OcrCandidate<LocalPilotAsq3IntervalMonths>,
    assessmentDate: candidates.assessmentDate as LocalAsq3OcrCandidate<string>,
    domains: Object.freeze(domains),
  });
}

function countRecognizedLines(value: string): number {
  if (typeof value !== 'string') return 0;
  return Math.min(4_000, value.split(/\r\n?|\n/gu).filter((line) => line.trim().length > 0).length);
}

function normalizeEvidenceText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

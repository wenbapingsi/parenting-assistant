import type {
  DocumentExtractionFieldSpec,
  DocumentParsingResult,
  DocumentTypeSpec,
  GenerationProvider,
  OcrResult,
  ProviderMetadata,
} from '@parenting-assistant/providers';

import {
  asq3DomainCandidates,
  localAsq3OcrEvidenceLines,
  type LocalAsq3OcrCandidate,
  mapLocalAsq3OcrResult,
} from './local-asq3-ocr.js';
import {
  LOCAL_DOCUMENT_SCHEMA_REGISTRY_VERSION,
  LOCAL_DOCUMENT_BUSINESS_SCHEMAS,
  type LocalDocumentBusinessSchema,
  type LocalDocumentFieldDefinition,
  type LocalRegisteredDocumentType,
  localDocumentBusinessSchema,
} from './local-document-schema-registry.js';
import {
  analyzeLocalDocumentOcr,
  type LocalDocumentUnderstandingResult,
} from './local-document-understanding.js';
import {
  analyzeLocalHealthExamOcr,
  type LocalHealthExamCandidate,
  type LocalHealthExamUnderstandingResult,
} from './local-health-exam-understanding.js';
import { projectRawDocumentToTransientOcrResult } from './local-raw-document-analysis.js';

export const LOCAL_DOCUMENT_INTAKE_VERSION = 'local-document-intake-v1' as const;
export const LOCAL_DOCUMENT_INTAKE_STAGES = Object.freeze([
  'extract',
  'classify',
  'map',
  'evidence',
  'review',
  'persist',
] as const);

export const LOCAL_DOCUMENT_INTAKE_DOCUMENT_TYPE_SPECS: readonly DocumentTypeSpec[] = Object.freeze(
  LOCAL_DOCUMENT_BUSINESS_SCHEMAS.map((schema) =>
    Object.freeze({
      id: schema.documentType,
      description: `${schema.label}；常见标题：${schema.documentAliases.join('、')}。`,
    }),
  ),
);

export const LOCAL_DOCUMENT_INTAKE_FIELD_SPECS: readonly DocumentExtractionFieldSpec[] =
  Object.freeze(
    LOCAL_DOCUMENT_BUSINESS_SCHEMAS.flatMap((schema) =>
      schema.fields.map((field) =>
        Object.freeze({
          key: field.path,
          description: `${schema.label}中的${field.label}；常见标签：${field.aliases.join('、')}。必须有原件文字证据，不得推断。`,
          value: documentFieldValueSpec(field),
        }),
      ),
    ),
  );

export type LocalDocumentIntakeTarget = LocalRegisteredDocumentType | 'auto';
export type LocalDocumentIntakeRouteSource =
  'deterministic' | 'semantic' | 'document_parser' | 'manual' | 'unknown';

export type LocalDocumentIntakeEvidence = Readonly<{
  id: string;
  text: string;
  confidence: number | null;
  page: number | null;
}>;

export type LocalDocumentIntakeField = Readonly<{
  path: string;
  label: string;
  kind: LocalDocumentFieldDefinition['kind'];
  unit: string | null;
  required: boolean;
  status: 'suggested' | 'uncertain' | 'missing';
  value: string | number | null;
  confidence: number | null;
  source: string;
  evidence: readonly LocalDocumentIntakeEvidence[];
}>;

export type LocalDocumentIntakeModel = Readonly<{
  status: 'applied' | 'not_configured' | 'not_consented' | 'failed';
  provider: string | null;
  model: string | null;
  failureCode: string | null;
}>;

export type LocalDocumentIntakeResult = Readonly<{
  intakeVersion: typeof LOCAL_DOCUMENT_INTAKE_VERSION;
  registryVersion: typeof LOCAL_DOCUMENT_SCHEMA_REGISTRY_VERSION;
  stages: typeof LOCAL_DOCUMENT_INTAKE_STAGES;
  routing: Readonly<{
    documentType: LocalRegisteredDocumentType | 'unknown';
    confidence: number;
    source: LocalDocumentIntakeRouteSource;
    schemaId: string | null;
    storageTarget: string | null;
    targetAvailable: boolean;
  }>;
  classificationCandidates: readonly Readonly<{
    documentType: LocalRegisteredDocumentType;
    confidence: number;
  }>[];
  model: LocalDocumentIntakeModel;
  recognizedLineCount: number;
  candidateCount: number;
  uncertainFields: readonly string[];
  missingFields: readonly string[];
  fields: readonly LocalDocumentIntakeField[];
}>;

export type AnalyzeLocalDocumentIntakeInput = Readonly<{
  ocrResult: OcrResult;
  targetDocumentType: LocalDocumentIntakeTarget;
  generationProvider?: GenerationProvider;
  semanticAnalysisConsent: boolean;
  correlationId: string;
  documentParserHint?: LocalRegisteredDocumentType;
  signal?: AbortSignal;
}>;

type AnalysisPair = Readonly<{
  asq3: LocalDocumentUnderstandingResult;
  health: LocalHealthExamUnderstandingResult;
}>;

const ASQ_DOMAINS = Object.freeze([
  'communication',
  'grossMotor',
  'fineMotor',
  'problemSolving',
  'personalSocial',
] as const);

/**
 * Provider-independent business intake. Extraction is supplied once by the caller; this layer only
 * classifies and maps the transient evidence through registered business-schema adapters.
 */
export async function analyzeLocalDocumentIntake(
  input: AnalyzeLocalDocumentIntakeInput,
): Promise<LocalDocumentIntakeResult> {
  const deterministic = await deterministicAnalyses(input);
  let analyses = deterministic;
  let selected = selectDeterministicTarget(input, deterministic);
  let routeSource: LocalDocumentIntakeRouteSource = selected.source;

  if (
    selected.documentType === 'unknown' &&
    input.generationProvider !== undefined &&
    input.semanticAnalysisConsent
  ) {
    const semanticAsq = await analyzeAsq(input, true);
    analyses = Object.freeze({ ...analyses, asq3: semanticAsq });
    if (semanticAsq.routing.documentType === 'asq3_report') {
      selected = Object.freeze({
        documentType: 'asq3_report' as const,
        source: 'semantic' as const,
      });
      routeSource = 'semantic';
    } else {
      const semanticHealth = await analyzeHealth(input, true);
      analyses = Object.freeze({ ...analyses, health: semanticHealth });
      if (semanticHealth.routing.documentType === 'child_health_exam') {
        selected = Object.freeze({
          documentType: 'child_health_exam' as const,
          source: 'semantic' as const,
        });
        routeSource = 'semantic';
      }
    }
  }

  if (
    selected.documentType !== 'unknown' &&
    input.generationProvider !== undefined &&
    input.semanticAnalysisConsent &&
    selectedAnalysis(analyses, selected.documentType).model.status !== 'applied'
  ) {
    analyses =
      selected.documentType === 'asq3_report'
        ? Object.freeze({ ...analyses, asq3: await analyzeAsq(input, true, selected.source) })
        : Object.freeze({ ...analyses, health: await analyzeHealth(input, true, selected.source) });
  }

  return intakeResult(input, analyses, selected.documentType, routeSource);
}

export async function analyzeLocalRawDocumentIntake(
  input: Omit<AnalyzeLocalDocumentIntakeInput, 'ocrResult'> & Readonly<{ result: unknown }>,
): Promise<LocalDocumentIntakeResult> {
  return await analyzeLocalDocumentIntake({
    ...input,
    ocrResult: projectRawDocumentToTransientOcrResult(input.result),
  });
}

export async function analyzeLocalParsedDocumentIntake(
  input: Omit<AnalyzeLocalDocumentIntakeInput, 'ocrResult' | 'documentParserHint'> &
    Readonly<{ result: DocumentParsingResult }>,
): Promise<LocalDocumentIntakeResult> {
  const hint = groundedDocumentParserHint(input.result);
  return await analyzeLocalDocumentIntake({
    ...input,
    ocrResult: textOnlyOcrResult(input.result.recognizedText, input.result.metadata),
    ...(hint === undefined ? {} : { documentParserHint: hint }),
  });
}

async function deterministicAnalyses(
  input: AnalyzeLocalDocumentIntakeInput,
): Promise<AnalysisPair> {
  const [asq3, health] = await Promise.all([analyzeAsq(input, false), analyzeHealth(input, false)]);
  return Object.freeze({ asq3, health });
}

async function analyzeAsq(
  input: AnalyzeLocalDocumentIntakeInput,
  semantic: boolean,
  routeSource?: LocalDocumentIntakeRouteSource,
): Promise<LocalDocumentUnderstandingResult> {
  const deterministicMapping = mapLocalAsq3OcrResult(input.ocrResult);
  const force =
    input.targetDocumentType === 'asq3_report' ||
    input.documentParserHint === 'asq3_report' ||
    routeSource === 'manual' ||
    routeSource === 'document_parser';
  return await analyzeLocalDocumentOcr({
    ocrResult: input.ocrResult,
    deterministicMapping,
    ...(semantic && input.generationProvider !== undefined
      ? { generationProvider: input.generationProvider }
      : {}),
    semanticAnalysisConsent: semantic && input.semanticAnalysisConsent,
    ...(force ? { documentTypeOverride: 'asq3_report' as const } : {}),
    correlationId: `${input.correlationId}-asq3`.slice(0, 128),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
}

async function analyzeHealth(
  input: AnalyzeLocalDocumentIntakeInput,
  semantic: boolean,
  routeSource?: LocalDocumentIntakeRouteSource,
): Promise<LocalHealthExamUnderstandingResult> {
  const force =
    input.targetDocumentType === 'child_health_exam' ||
    input.documentParserHint === 'child_health_exam' ||
    routeSource === 'manual' ||
    routeSource === 'document_parser';
  return await analyzeLocalHealthExamOcr({
    ocrResult: input.ocrResult,
    ...(semantic && input.generationProvider !== undefined
      ? { generationProvider: input.generationProvider }
      : {}),
    semanticAnalysisConsent: semantic && input.semanticAnalysisConsent,
    ...(force ? { documentTypeOverride: 'child_health_exam' as const } : {}),
    correlationId: `${input.correlationId}-health`.slice(0, 128),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
}

function selectDeterministicTarget(
  input: AnalyzeLocalDocumentIntakeInput,
  analyses: AnalysisPair,
): Readonly<{
  documentType: LocalRegisteredDocumentType | 'unknown';
  source: LocalDocumentIntakeRouteSource;
}> {
  if (input.targetDocumentType !== 'auto') {
    return Object.freeze({ documentType: input.targetDocumentType, source: 'manual' as const });
  }
  if (input.documentParserHint !== undefined) {
    return Object.freeze({
      documentType: input.documentParserHint,
      source: 'document_parser' as const,
    });
  }
  const extractedText = normalized(input.ocrResult.text);
  const explicitAsq = /(?:asq\s*[-－—]?\s*3|年龄与发育进程问卷)/iu.test(extractedText);
  const explicitHealth = /(?:儿童健康检查|健康体检|儿童保健|体格检查)/u.test(extractedText);
  if (explicitAsq && !explicitHealth) {
    return Object.freeze({
      documentType: 'asq3_report' as const,
      source: 'deterministic' as const,
    });
  }
  if (explicitHealth && !explicitAsq) {
    return Object.freeze({
      documentType: 'child_health_exam' as const,
      source: 'deterministic' as const,
    });
  }
  const asqConfidence = analyses.asq3.routing.confidence;
  const healthConfidence = analyses.health.routing.confidence;
  if (asqConfidence === 0 && healthConfidence === 0) {
    return Object.freeze({ documentType: 'unknown' as const, source: 'unknown' as const });
  }
  if (asqConfidence === healthConfidence) {
    return Object.freeze({ documentType: 'unknown' as const, source: 'unknown' as const });
  }
  return asqConfidence > healthConfidence
    ? Object.freeze({ documentType: 'asq3_report' as const, source: 'deterministic' as const })
    : Object.freeze({
        documentType: 'child_health_exam' as const,
        source: 'deterministic' as const,
      });
}

function intakeResult(
  input: AnalyzeLocalDocumentIntakeInput,
  analyses: AnalysisPair,
  documentType: LocalRegisteredDocumentType | 'unknown',
  source: LocalDocumentIntakeRouteSource,
): LocalDocumentIntakeResult {
  const classificationCandidates = Object.freeze([
    Object.freeze({
      documentType: 'asq3_report' as const,
      confidence: analyses.asq3.routing.confidence,
    }),
    Object.freeze({
      documentType: 'child_health_exam' as const,
      confidence: analyses.health.routing.confidence,
    }),
  ]);
  if (documentType === 'unknown') {
    return Object.freeze({
      intakeVersion: LOCAL_DOCUMENT_INTAKE_VERSION,
      registryVersion: LOCAL_DOCUMENT_SCHEMA_REGISTRY_VERSION,
      stages: LOCAL_DOCUMENT_INTAKE_STAGES,
      routing: Object.freeze({
        documentType: 'unknown' as const,
        confidence: 0,
        source: 'unknown' as const,
        schemaId: null,
        storageTarget: null,
        targetAvailable: false,
      }),
      classificationCandidates,
      model: unselectedIntakeModel(input, analyses),
      recognizedLineCount: mapLocalAsq3OcrResult(input.ocrResult).recognizedLineCount,
      candidateCount: 0,
      uncertainFields: Object.freeze([]),
      missingFields: Object.freeze([]),
      fields: Object.freeze([]),
    });
  }

  const schema = localDocumentBusinessSchema(documentType);
  const selected = selectedAnalysis(analyses, documentType);
  const confidence = source === 'manual' ? 100 : selected.routing.confidence;
  const recognizedLineCount =
    documentType === 'asq3_report'
      ? mapLocalAsq3OcrResult(input.ocrResult).recognizedLineCount
      : analyses.health.recognizedLineCount;
  const fields =
    documentType === 'asq3_report'
      ? asqFields(schema, analyses.asq3, input.ocrResult)
      : healthFields(schema, analyses.health, input.ocrResult);
  return Object.freeze({
    intakeVersion: LOCAL_DOCUMENT_INTAKE_VERSION,
    registryVersion: LOCAL_DOCUMENT_SCHEMA_REGISTRY_VERSION,
    stages: LOCAL_DOCUMENT_INTAKE_STAGES,
    routing: Object.freeze({
      documentType,
      confidence,
      source,
      schemaId: schema.id,
      storageTarget: schema.storageTarget,
      targetAvailable: true,
    }),
    classificationCandidates,
    model: intakeModel(selected),
    recognizedLineCount,
    candidateCount: selected.candidateCount,
    uncertainFields: selected.uncertainFields,
    missingFields: selected.missingFields,
    fields,
  });
}

function selectedAnalysis(
  analyses: AnalysisPair,
  documentType: LocalRegisteredDocumentType,
): LocalDocumentUnderstandingResult | LocalHealthExamUnderstandingResult {
  return documentType === 'asq3_report' ? analyses.asq3 : analyses.health;
}

function asqFields(
  schema: LocalDocumentBusinessSchema,
  result: LocalDocumentUnderstandingResult,
  ocrResult: OcrResult,
): readonly LocalDocumentIntakeField[] {
  const mappings = new Map(result.fieldMappings.map((mapping) => [mapping.field, mapping]));
  return Object.freeze(
    schema.fields.map((field) => {
      const candidate = asqCandidate(result, field.path);
      const mapping = mappings.get(field.path as never);
      return intakeField(
        field,
        candidate,
        mapping?.source ?? 'none',
        intakeEvidence(schema, field, candidate, mapping?.evidenceLineIds ?? [], ocrResult, 'L'),
      );
    }),
  );
}

function healthFields(
  schema: LocalDocumentBusinessSchema,
  result: LocalHealthExamUnderstandingResult,
  ocrResult: OcrResult,
): readonly LocalDocumentIntakeField[] {
  return Object.freeze(
    schema.fields.map((field) => {
      const candidate = healthCandidate(result, field.path);
      return intakeField(
        field,
        candidate,
        candidate.source,
        intakeEvidence(schema, field, candidate, candidate.evidenceLineIds, ocrResult, 'H'),
      );
    }),
  );
}

function intakeEvidence(
  schema: LocalDocumentBusinessSchema,
  definition: LocalDocumentFieldDefinition,
  candidate: LocalAsq3OcrCandidate<string | number> | LocalHealthExamCandidate<string | number>,
  evidenceLineIds: readonly string[],
  ocrResult: OcrResult,
  idPrefix: 'L' | 'H',
): readonly LocalDocumentIntakeEvidence[] {
  const lines = localAsq3OcrEvidenceLines(ocrResult).slice(0, 1_000);
  const indexed = lines.map((line, index) =>
    Object.freeze({
      id: `${idPrefix}${String(index + 1).padStart(4, '0')}`,
      text: line.text,
      confidence: line.confidence,
      page: line.page,
    }),
  );
  const explicit = indexed.filter(({ id }) => evidenceLineIds.includes(id)).slice(0, 3);
  if (explicit.length > 0 || candidate.value === undefined) return Object.freeze(explicit);
  const candidateValue = candidate.value;

  const relatedScore = definition.path.endsWith('.result')
    ? schema.fields.find(({ path }) => path === definition.path.replace(/\.result$/u, '.score'))
    : undefined;
  const domain = ASQ_DOMAINS.find((name) => definition.path.startsWith('domains.' + name + '.'));
  const aliases = [...definition.aliases, ...(relatedScore?.aliases ?? [])].map(normalized);
  const pages = new Set(candidatePages(candidate));
  return Object.freeze(
    indexed
      .filter((line) => pages.size === 0 || line.page === null || pages.has(line.page))
      .filter((line) => {
        if (domain !== undefined) {
          const { scores, results } = asq3DomainCandidates([line], domain);
          const matches = definition.path.endsWith('.score') ? scores : results;
          if (matches.some(({ value }) => value === candidateValue)) return true;
        }
        const text = normalized(line.text);
        return aliases.some((alias) => text.includes(alias)) && valueAppears(candidateValue, text);
      })
      .slice(0, 3),
  );
}

function candidatePages(
  candidate: LocalAsq3OcrCandidate<string | number> | LocalHealthExamCandidate<string | number>,
): readonly number[] {
  return 'locations' in candidate
    ? candidate.locations.flatMap(({ page }) => (page === null ? [] : [page]))
    : candidate.pages;
}

function valueAppears(value: string | number, text: string): boolean {
  if (typeof value === 'number') {
    return [...text.matchAll(/(?:^|[^0-9.])(\d{1,4}(?:\.\d{1,4})?)(?=$|[^0-9.])/gu)].some(
      (match) => Number(match[1]) === value,
    );
  }
  if (value === 'on_schedule') return /(?:符合.*预期|合乎进度|正常区|白区)/u.test(text);
  if (value === 'above_cutoff') return /(?:高于.*(?:临界值|界值))/u.test(text);
  if (value === 'monitoring') return /(?:监测区|关注区|灰区|需要关注|接近.*界值)/u.test(text);
  if (value === 'below_cutoff') return /(?:低于.*界值|需要进一步评估|转介区|黑区)/u.test(text);
  return text.includes(normalized(value));
}

function intakeField(
  definition: LocalDocumentFieldDefinition,
  candidate: LocalAsq3OcrCandidate<string | number> | LocalHealthExamCandidate<string | number>,
  source: string,
  evidence: readonly LocalDocumentIntakeEvidence[],
): LocalDocumentIntakeField {
  return Object.freeze({
    path: definition.path,
    label: definition.label,
    kind: definition.kind,
    unit: definition.unit,
    required: definition.required,
    status: candidate.status,
    value: candidate.value ?? null,
    confidence: candidate.confidence,
    source,
    evidence: Object.freeze(evidence.map((item) => Object.freeze({ ...item }))),
  });
}

function asqCandidate(
  result: LocalDocumentUnderstandingResult,
  path: string,
): LocalAsq3OcrCandidate<string | number> {
  if (path === 'questionnaireIntervalMonths') return result.suggestions.questionnaireIntervalMonths;
  if (path === 'assessmentDate') return result.suggestions.assessmentDate;
  const match = /^domains\.([A-Za-z]+)\.(score|result)$/u.exec(path);
  if (match === null || !ASQ_DOMAINS.some((domain) => domain === match[1])) {
    return missingAsqCandidate();
  }
  const domain = match[1] as (typeof ASQ_DOMAINS)[number];
  return match[2] === 'score'
    ? result.suggestions.domains[domain].score
    : result.suggestions.domains[domain].result;
}

function healthCandidate(
  result: LocalHealthExamUnderstandingResult,
  path: string,
): LocalHealthExamCandidate<string | number> {
  if (path === 'examDate') return result.suggestions.examDate;
  if (path === 'ageMonths') return result.suggestions.ageMonths;
  if (path === 'measurements.heightCm') return result.suggestions.measurements.heightCm;
  if (path === 'measurements.weightKg') return result.suggestions.measurements.weightKg;
  if (path === 'measurements.headCircumferenceCm') {
    return result.suggestions.measurements.headCircumferenceCm;
  }
  if (path === 'measurements.teethCount') return result.suggestions.measurements.teethCount;
  if (path === 'assessment') return result.suggestions.assessment;
  if (path === 'followUpDate') return result.suggestions.followUpDate;
  return missingHealthCandidate();
}

function intakeModel(
  result: LocalDocumentUnderstandingResult | LocalHealthExamUnderstandingResult,
): LocalDocumentIntakeModel {
  if ('metadata' in result.model) {
    return Object.freeze({
      status: result.model.status,
      provider: result.model.metadata?.provider ?? null,
      model: result.model.metadata?.model ?? null,
      failureCode: result.model.failureCode,
    });
  }
  return Object.freeze({
    status: result.model.status,
    provider: result.model.provider,
    model: result.model.model,
    failureCode: result.model.failureCode,
  });
}

function unselectedIntakeModel(
  input: AnalyzeLocalDocumentIntakeInput,
  analyses: AnalysisPair,
): LocalDocumentIntakeModel {
  const attempted = [intakeModel(analyses.asq3), intakeModel(analyses.health)];
  const failed = attempted.find(({ status }) => status === 'failed');
  if (failed !== undefined) return failed;
  const applied = attempted.find(({ status }) => status === 'applied');
  if (applied !== undefined) return applied;
  return Object.freeze({
    status:
      input.generationProvider === undefined
        ? ('not_configured' as const)
        : ('not_consented' as const),
    provider: null,
    model: null,
    failureCode: null,
  });
}

function groundedDocumentParserHint(
  result: DocumentParsingResult,
): LocalRegisteredDocumentType | undefined {
  if (
    result.documentType.value !== 'asq3_report' &&
    result.documentType.value !== 'child_health_exam'
  ) {
    return undefined;
  }
  const recognized = normalized(result.recognizedText);
  return result.documentType.evidence.some((evidence) => {
    const text = normalized(evidence.text);
    return text.length > 0 && recognized.includes(text);
  })
    ? result.documentType.value
    : undefined;
}

function textOnlyOcrResult(text: string, metadata: ProviderMetadata): OcrResult {
  return Object.freeze({ text, words: Object.freeze([]), metadata });
}

function normalized(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('zh-CN');
}

function missingAsqCandidate(): LocalAsq3OcrCandidate<string | number> {
  return Object.freeze({
    status: 'missing' as const,
    confidence: null,
    locations: Object.freeze([]),
  });
}

function missingHealthCandidate(): LocalHealthExamCandidate<string | number> {
  return Object.freeze({
    status: 'missing' as const,
    confidence: null,
    evidenceLineIds: Object.freeze([]),
    pages: Object.freeze([]),
    source: 'none' as const,
  });
}

function documentFieldValueSpec(
  field: LocalDocumentFieldDefinition,
): DocumentExtractionFieldSpec['value'] {
  if (field.path.endsWith('.result')) {
    return Object.freeze({
      type: 'string' as const,
      maxLength: 32,
      allowedValues: Object.freeze(['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff']),
    });
  }
  if (field.kind === 'date') {
    return Object.freeze({ type: 'string' as const, maxLength: 10 });
  }
  if (field.kind === 'text') {
    return Object.freeze({ type: 'string' as const, maxLength: 500 });
  }
  const minimum = field.minimum ?? -1_000_000;
  const maximum = field.maximum ?? 1_000_000;
  return Object.freeze({
    type: field.kind === 'integer' ? ('integer' as const) : ('number' as const),
    minimum,
    maximum,
  });
}

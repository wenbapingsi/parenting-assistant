import {
  LOCAL_PILOT_ASQ3_INTERVAL_MONTHS,
  type LocalPilotAsq3Domain,
  type LocalPilotAsq3IntervalMonths,
  type LocalPilotAsq3ResultZone,
} from '@parenting-assistant/db';
import {
  MAX_OCR_CONTENT_CHARACTERS,
  type OcrPoint,
  type OcrResult,
  type OcrWord,
} from '@parenting-assistant/providers';

export const LOCAL_ASQ3_OCR_MAPPER_VERSION = 'asq3-ocr-mapper-v2';
export const LOCAL_ASQ3_OCR_HIGH_CONFIDENCE = 80;
export const LOCAL_ASQ3_OCR_MACOS_VISION_HIGH_CONFIDENCE = 50;
const MAX_EVIDENCE_LINES = 4_000;
const MAX_EVIDENCE_LINE_CHARACTERS = 1_000;
const MAX_RETURNED_LOCATIONS = 3;
const LOCAL_ASQ3_DOMAIN_KEYS = Object.freeze([
  'communication',
  'grossMotor',
  'fineMotor',
  'problemSolving',
  'personalSocial',
] as const satisfies readonly LocalPilotAsq3Domain[]);

export type LocalAsq3OcrLocation = Readonly<{ page: number | null }>;

export type LocalAsq3OcrCandidate<T> = Readonly<{
  status: 'suggested' | 'uncertain' | 'missing';
  value?: T;
  confidence: number | null;
  locations: readonly LocalAsq3OcrLocation[];
}>;

export type LocalAsq3OcrDomainSuggestions = Readonly<{
  score: LocalAsq3OcrCandidate<number>;
  result: LocalAsq3OcrCandidate<LocalPilotAsq3ResultZone>;
}>;

export type LocalAsq3OcrSuggestions = Readonly<{
  questionnaireIntervalMonths: LocalAsq3OcrCandidate<LocalPilotAsq3IntervalMonths>;
  assessmentDate: LocalAsq3OcrCandidate<string>;
  domains: Readonly<Record<LocalPilotAsq3Domain, LocalAsq3OcrDomainSuggestions>>;
}>;

export type LocalAsq3OcrMapping = Readonly<{
  mapperVersion: typeof LOCAL_ASQ3_OCR_MAPPER_VERSION;
  recognizedLineCount: number;
  candidateCount: number;
  suggestions: LocalAsq3OcrSuggestions;
  uncertainFields: readonly string[];
  missingFields: readonly string[];
}>;

export class LocalAsq3OcrOutputError extends Error {
  constructor() {
    super('OCR output is invalid');
    this.name = 'LocalAsq3OcrOutputError';
  }
}

export type LocalAsq3OcrEvidenceLine = Readonly<{
  text: string;
  confidence: number | null;
  page: number | null;
  origin: 'provider_observation' | 'reconstructed_row' | 'provider_text';
  rowId: string | null;
}>;

type EvidenceBox = Readonly<{
  left: number;
  top: number;
  right: number;
  bottom: number;
}>;

type PositionedEvidenceLine = LocalAsq3OcrEvidenceLine &
  Readonly<{
    box: EvidenceBox | null;
  }>;

type LocatedValue<T extends string | number> = Readonly<{
  value: T;
  confidence: number | null;
  page: number | null;
}>;

/**
 * These are deliberately bounded, ASQ-specific aliases. Short labels such as `语言`, `运动`,
 * `认知`, `学习`, and `适应` remain semantic-only because they are also used by other
 * developmental instruments.
 */
const DOMAIN_ALIASES = Object.freeze({
  communication: Object.freeze([
    'communication',
    '沟通',
    '交流',
    '沟通交流',
    '语言沟通',
    '语言交流',
    '语言理解与表达',
    '语言理解表达',
    '言语沟通',
    '溝通',
  ]),
  grossMotor: Object.freeze([
    'gross motor',
    '粗大动作',
    '大运动',
    '大肌肉动作',
    '粗大运动',
    '大动作',
    '大肌肉运动',
    '身体移动',
    '粗大動作',
    '粗大運動',
  ]),
  fineMotor: Object.freeze([
    'fine motor',
    '精细动作',
    '小肌肉动作',
    '精细运动',
    '小动作',
    '手部动作',
    '精细操作',
    '手部精细操作',
    '手眼协调',
    '精細動作',
    '精細運動',
  ]),
  problemSolving: Object.freeze([
    'problem solving',
    '解决问题',
    '问题解决',
    '问题处理',
    '认知学习',
    '认知与学习',
    '学习与探索',
    '认知与问题处理',
    '解決問題',
    '問題解決',
  ]),
  personalSocial: Object.freeze([
    'personal social',
    '个人社会',
    '个人一社会',
    '个人与社会',
    '个人社交',
    '个人社会性',
    '自理与社交',
    '社会交往与自理',
    '自我照顾与社会互动',
    '個人社會',
    '個人與社會',
  ]),
} as const satisfies Readonly<Record<LocalPilotAsq3Domain, readonly string[]>>);

const RESULT_ZONE_PATTERNS = Object.freeze({
  on_schedule:
    /(?:on[\s_-]*schedule|符合(?:该?阶段)?预期|发展(?:合乎进度|符合预期)|合乎进度|正常区)/iu,
  above_cutoff: /(?:above(?:\s+the)?\s+cutoff|高于(?:临界值|界值))/iu,
  monitoring:
    /(?:monitor(?:ing)?(?:\s+zone)?|监测区|关注区|需要(?:提供学习活动并)?(?:进行)?监测|接近(?:临界值|界值))/iu,
  below_cutoff: /(?:below(?:\s+the)?\s+cutoff|低于(?:临界值|界值)|转介区|需要进一步评估)/iu,
} as const satisfies Readonly<Record<LocalPilotAsq3ResultZone, RegExp>>);

const SCORE_WITH_LABEL_PATTERN =
  /(?:总分|领域得分|得分|评分|分数|total\s*score|score)\s*[:：=]?\s*(\d{1,2}(?:\.\d{1,2})?)/giu;
const SCORE_ONLY_REMAINDER_PATTERN =
  /^\s*(?:领域|能力)?\s*[-:：|=]?\s*(\d{1,2}(?:\.\d{1,2})?)\s*(?:分)?\s*[-:：|=,，;；]?\s*(?:(?:on[\s_-]*schedule|above(?:\s+the)?\s+cutoff|monitor(?:ing)?(?:\s+zone)?|below(?:\s+the)?\s+cutoff|符合(?:该?阶段)?预期|发展(?:合乎进度|符合预期)|合乎进度|高于(?:临界值|界值)|正常区|监测区|关注区|需要(?:提供学习活动并)?(?:进行)?监测|接近(?:临界值|界值)|低于(?:临界值|界值)|转介区|需要进一步评估))?\s*$/iu;
const SCORE_TOKEN_PATTERN = /(?<![0-9.])\d{1,2}(?:\.\d{1,2})?(?![0-9.])/gu;
const NON_DOMAIN_ROW_LABELS = new Set([
  '得分',
  '总分',
  '评分',
  '分数',
  'score',
  'totalscore',
  '结果',
  '区域',
  'result',
  '能区',
  '领域',
  '项目',
  '评估项',
  '评分项',
  '完成日期',
  '评估日期',
  '出生日期',
  '问卷月龄',
]);

const ALL_FIELD_NAMES = Object.freeze([
  'questionnaireIntervalMonths',
  'assessmentDate',
  ...LOCAL_ASQ3_DOMAIN_KEYS.flatMap((domain) => [
    `domains.${domain}.score`,
    `domains.${domain}.result`,
  ]),
]);

/**
 * Converts bounded OCR evidence into narrow ASQ-3 candidates. Raw recognition text and word lists
 * are deliberately absent from the returned value. A result zone is accepted only when printed.
 */
export function mapLocalAsq3OcrResult(value: unknown): LocalAsq3OcrMapping {
  const evidence = localAsq3OcrEvidenceLines(value);
  const confidenceThreshold = suggestedConfidenceThreshold(value);
  const uncertainFields: string[] = [];
  const missingFields: string[] = [];
  const suggestions = {
    questionnaireIntervalMonths: resolveCandidate(
      intervalCandidates(evidence),
      confidenceThreshold,
    ),
    assessmentDate: resolveCandidate(dateCandidates(evidence), confidenceThreshold),
    domains: {} as Record<LocalPilotAsq3Domain, LocalAsq3OcrDomainSuggestions>,
  };

  for (const domain of LOCAL_ASQ3_DOMAIN_KEYS) {
    const candidates = asq3DomainCandidates(evidence, domain);
    suggestions.domains[domain] = Object.freeze({
      score: resolveCandidate(candidates.scores, confidenceThreshold),
      result: resolveCandidate(candidates.results, confidenceThreshold),
    });
  }

  const candidatesByField = new Map<string, LocalAsq3OcrCandidate<string | number>>([
    ['questionnaireIntervalMonths', suggestions.questionnaireIntervalMonths],
    ['assessmentDate', suggestions.assessmentDate],
  ]);
  for (const domain of LOCAL_ASQ3_DOMAIN_KEYS) {
    candidatesByField.set(`domains.${domain}.score`, suggestions.domains[domain].score);
    candidatesByField.set(`domains.${domain}.result`, suggestions.domains[domain].result);
  }
  let candidateCount = 0;
  for (const field of ALL_FIELD_NAMES) {
    const candidate = candidatesByField.get(field);
    if (candidate === undefined) throw new LocalAsq3OcrOutputError();
    if (candidate.status === 'uncertain') uncertainFields.push(field);
    if (candidate.status === 'missing') missingFields.push(field);
    if (candidate.status !== 'missing') candidateCount += 1;
  }

  return Object.freeze({
    mapperVersion: LOCAL_ASQ3_OCR_MAPPER_VERSION,
    recognizedLineCount: evidence.length,
    candidateCount,
    suggestions: Object.freeze({
      questionnaireIntervalMonths: suggestions.questionnaireIntervalMonths,
      assessmentDate: suggestions.assessmentDate,
      domains: Object.freeze(suggestions.domains),
    }),
    uncertainFields: Object.freeze(uncertainFields),
    missingFields: Object.freeze(missingFields),
  });
}

/**
 * Produces bounded OCR evidence plus code-owned rows reconstructed from non-overlapping cells on
 * the same horizontal line. Geometry never leaves this function; callers receive only an opaque
 * row ID and the combined literal text needed for evidence-grounded matching.
 */
export function localAsq3OcrEvidenceLines(value: unknown): readonly LocalAsq3OcrEvidenceLine[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalAsq3OcrOutputError();
  }
  const candidate = value as Partial<OcrResult>;
  if (
    typeof candidate.text !== 'string' ||
    candidate.text.length > MAX_OCR_CONTENT_CHARACTERS ||
    !Array.isArray(candidate.words)
  ) {
    throw new LocalAsq3OcrOutputError();
  }

  const observations: PositionedEvidenceLine[] = [];
  const wordTexts = new Set<string>();
  for (const word of candidate.words.slice(0, MAX_EVIDENCE_LINES)) {
    const parsed = evidenceFromWord(word);
    if (parsed === undefined) continue;
    observations.push(parsed);
    wordTexts.add(parsed.text);
  }
  const lines: LocalAsq3OcrEvidenceLine[] = [
    ...reconstructedScoreRows(observations),
    ...observations.map(publicEvidenceLine),
  ].slice(0, MAX_EVIDENCE_LINES);
  for (const rawLine of candidate.text.split(/\r\n?|\n/gu)) {
    if (lines.length >= MAX_EVIDENCE_LINES) break;
    const text = normalizeEvidenceText(rawLine);
    if (text.length === 0 || wordTexts.has(text)) continue;
    lines.push(
      Object.freeze({
        text,
        confidence: null,
        page: null,
        origin: 'provider_text' as const,
        rowId: null,
      }),
    );
  }
  return Object.freeze(lines);
}

function evidenceFromWord(value: unknown): PositionedEvidenceLine | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalAsq3OcrOutputError();
  }
  const word = value as Partial<OcrWord>;
  if (typeof word.text !== 'string' || !Array.isArray(word.polygon)) {
    throw new LocalAsq3OcrOutputError();
  }
  const box = evidenceBox(word.polygon);
  const confidence = word.confidence;
  if (
    confidence !== undefined &&
    (!Number.isFinite(confidence) || confidence < 0 || confidence > 100)
  ) {
    throw new LocalAsq3OcrOutputError();
  }
  const page = word.page;
  if (page !== undefined && (!Number.isSafeInteger(page) || page < 1 || page > 1_000)) {
    throw new LocalAsq3OcrOutputError();
  }
  const text = normalizeEvidenceText(word.text);
  if (text.length === 0) return undefined;
  return Object.freeze({
    text,
    confidence: confidence ?? null,
    page: page ?? null,
    origin: 'provider_observation' as const,
    rowId: null,
    box,
  });
}

function evidenceBox(value: readonly OcrPoint[]): EvidenceBox | null {
  if (value.length > 16) throw new LocalAsq3OcrOutputError();
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const point of value) {
    if (
      typeof point !== 'object' ||
      point === null ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      Math.abs(point.x) > 1_000_000 ||
      Math.abs(point.y) > 1_000_000
    ) {
      throw new LocalAsq3OcrOutputError();
    }
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  if (value.length < 2 || right <= left || bottom <= top) return null;
  return Object.freeze({ left, top, right, bottom });
}

function reconstructedScoreRows(
  observations: readonly PositionedEvidenceLine[],
): readonly LocalAsq3OcrEvidenceLine[] {
  const positioned = observations
    .filter(
      (line): line is PositionedEvidenceLine & { page: number; box: EvidenceBox } =>
        line.page !== null && line.box !== null,
    )
    .sort(comparePositionedLines);
  const physicalRows: Array<{
    page: number;
    members: Array<PositionedEvidenceLine & { page: number; box: EvidenceBox }>;
  }> = [];

  for (const line of positioned) {
    let bestRow:
      | {
          page: number;
          members: Array<PositionedEvidenceLine & { page: number; box: EvidenceBox }>;
        }
      | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const row of physicalRows) {
      if (
        row.page !== line.page ||
        !row.members.some((member) => sharesTextRow(member.box, line.box))
      ) {
        continue;
      }
      const distance = Math.min(
        ...row.members.map((member) => Math.abs(boxCenterY(member.box) - boxCenterY(line.box))),
      );
      if (distance < bestDistance) {
        bestRow = row;
        bestDistance = distance;
      }
    }
    if (bestRow === undefined) {
      physicalRows.push({ page: line.page, members: [line] });
    } else {
      bestRow.members.push(line);
    }
  }

  const rows: LocalAsq3OcrEvidenceLine[] = [];
  for (const physicalRow of physicalRows.sort(comparePhysicalRows)) {
    const cells = physicalRow.members.sort((left, right) => left.box.left - right.box.left);
    const selected = genericScoreRowCells(cells);
    if (selected === undefined) continue;
    const rowId = `R${String(rows.length + 1).padStart(4, '0')}`;
    rows.push(
      Object.freeze({
        text: selected.map((cell) => cell.text).join(' '),
        confidence: aggregateConfidence(
          selected.map((cell) => ({
            value: cell.text,
            confidence: cell.confidence,
            page: cell.page,
          })),
        ),
        page: physicalRow.page,
        origin: 'reconstructed_row' as const,
        rowId,
      }),
    );
  }
  return Object.freeze(rows);
}

function genericScoreRowCells(
  cells: readonly (PositionedEvidenceLine & { page: number; box: EvidenceBox })[],
): readonly (PositionedEvidenceLine & { page: number; box: EvidenceBox })[] | undefined {
  const scoreCells = cells.filter((cell) => standaloneScore(cell.text) !== undefined);
  for (const score of scoreCells) {
    const label = [...cells]
      .reverse()
      .find(
        (cell) =>
          cell.box.left <= score.box.left &&
          horizontallyDistinct(cell.box, score.box) &&
          potentialDomainRowLabel(cell.text),
      );
    if (label === undefined) continue;

    // Multiple score-like cells to the right may be thresholds or sub-scores. Keep that row as
    // separate provider observations instead of manufacturing a misleading label/score pair.
    const scoreCellsAfterLabel = scoreCells.filter(
      (cell) => cell.box.left >= label.box.left && horizontallyDistinct(label.box, cell.box),
    );
    if (scoreCellsAfterLabel.length !== 1 || scoreCellsAfterLabel[0] !== score) continue;

    const zone = cells.find(
      (cell) =>
        cell.box.left >= score.box.left &&
        horizontallyDistinct(score.box, cell.box) &&
        printedResultZone(cell.text) !== undefined,
    );
    return zone === undefined ? [label, score] : [label, score, zone];
  }
  return undefined;
}

function potentialDomainRowLabel(value: string): boolean {
  const normalized = normalizeDomainLabel(value);
  return (
    normalized.length >= 2 &&
    /\p{L}/u.test(normalized) &&
    !NON_DOMAIN_ROW_LABELS.has(normalized) &&
    !/^asq\d*$/u.test(normalized) &&
    printedResultZone(value) === undefined
  );
}

function publicEvidenceLine(line: PositionedEvidenceLine): LocalAsq3OcrEvidenceLine {
  return Object.freeze({
    text: line.text,
    confidence: line.confidence,
    page: line.page,
    origin: line.origin,
    rowId: line.rowId,
  });
}

function comparePositionedLines(
  left: PositionedEvidenceLine & { page: number; box: EvidenceBox },
  right: PositionedEvidenceLine & { page: number; box: EvidenceBox },
): number {
  return (
    left.page - right.page ||
    boxCenterY(left.box) - boxCenterY(right.box) ||
    left.box.left - right.box.left
  );
}

function comparePhysicalRows(
  left: Readonly<{ page: number; members: readonly { box: EvidenceBox }[] }>,
  right: Readonly<{ page: number; members: readonly { box: EvidenceBox }[] }>,
): number {
  return (
    left.page - right.page ||
    Math.min(...left.members.map((member) => member.box.top)) -
      Math.min(...right.members.map((member) => member.box.top))
  );
}

function sharesTextRow(left: EvidenceBox, right: EvidenceBox): boolean {
  const overlap = Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top);
  const minimumHeight = Math.min(left.bottom - left.top, right.bottom - right.top);
  if (overlap > 0 && overlap / minimumHeight >= 0.45) return true;
  return Math.abs(boxCenterY(left) - boxCenterY(right)) <= minimumHeight * 0.5;
}

function horizontallyDistinct(left: EvidenceBox, right: EvidenceBox): boolean {
  const overlap = Math.min(left.right, right.right) - Math.max(left.left, right.left);
  if (overlap <= 0) return true;
  const minimumWidth = Math.min(left.right - left.left, right.right - right.left);
  return overlap / minimumWidth <= 0.2;
}

function boxCenterY(box: EvidenceBox): number {
  return (box.top + box.bottom) / 2;
}

function standaloneScore(value: string): number | undefined {
  return boundedScore(/^\s*(\d{1,2}(?:\.\d{1,2})?)\s*(?:分)?\s*$/u.exec(value)?.[1]);
}

function printedResultZone(value: string): LocalPilotAsq3ResultZone | undefined {
  for (const zone of ['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff'] as const) {
    if (RESULT_ZONE_PATTERNS[zone].test(value)) return zone;
  }
  return undefined;
}

function normalizeEvidenceText(value: string): string {
  return [...value]
    .map((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint <= 0x1f || codePoint === 0x7f ? ' ' : character;
    })
    .join('')
    .normalize('NFKC')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, MAX_EVIDENCE_LINE_CHARACTERS);
}

function intervalCandidates(
  evidence: readonly LocalAsq3OcrEvidenceLine[],
): readonly LocatedValue<LocalPilotAsq3IntervalMonths>[] {
  const candidates: LocatedValue<LocalPilotAsq3IntervalMonths>[] = [];
  const patterns = [
    /(?:问卷(?:阶段|月龄|年龄)?|月龄(?:阶段)?|年龄段|questionnaire(?:\s+(?:interval|age))?|age\s*interval)\s*[-:：=]?\s*(\d{1,2})\s*(?:个?月|months?)?/giu,
    /(?:ASQ(?:\s*[-®]?\s*3)?\s*)?(\d{1,2})\s*(?:个?月龄|个?月(?:龄)?问卷|月龄问卷|months?\s+questionnaire)/giu,
    /(\d{1,2})\s*个?月(?:龄)?\s*ASQ(?:\s*[-®]?\s*3)?/giu,
  ];
  for (const line of evidence) {
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      for (const match of line.text.matchAll(pattern)) {
        const parsed = Number(match[1]);
        if (
          Number.isSafeInteger(parsed) &&
          LOCAL_PILOT_ASQ3_INTERVAL_MONTHS.includes(parsed as LocalPilotAsq3IntervalMonths)
        ) {
          candidates.push(located(parsed as LocalPilotAsq3IntervalMonths, line));
        }
      }
    }
  }
  return candidates;
}

function dateCandidates(
  evidence: readonly LocalAsq3OcrEvidenceLine[],
): readonly LocatedValue<string>[] {
  const candidates: LocatedValue<string>[] = [];
  const pattern =
    /(?:(?:评估|测评|测试|检查|完成|填写)(?:问卷)?(?:日期|时间)?|assessment\s*date|date\s*(?:completed|of\s*assessment))\s*[-:：=]?\s*(\d{4})\s*(?:年|[./-])\s*(\d{1,2})\s*(?:月|[./-])\s*(\d{1,2})\s*日?/giu;
  for (const line of evidence) {
    pattern.lastIndex = 0;
    for (const match of line.text.matchAll(pattern)) {
      const canonical = canonicalCalendarDate(match[1], match[2], match[3]);
      if (canonical !== undefined) candidates.push(located(canonical, line));
    }
  }
  return candidates;
}

function canonicalCalendarDate(
  yearText: string | undefined,
  monthText: string | undefined,
  dayText: string | undefined,
): string | undefined {
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (
    !Number.isSafeInteger(year) ||
    !Number.isSafeInteger(month) ||
    !Number.isSafeInteger(day) ||
    year < 1900 ||
    year > 2200 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return undefined;
  }
  const candidate = new Date(Date.UTC(year, month - 1, day));
  if (
    candidate.getUTCFullYear() !== year ||
    candidate.getUTCMonth() !== month - 1 ||
    candidate.getUTCDate() !== day
  ) {
    return undefined;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function asq3DomainCandidates(
  evidence: readonly Pick<LocalAsq3OcrEvidenceLine, 'text' | 'confidence' | 'page'>[],
  domain: LocalPilotAsq3Domain,
): Readonly<{
  scores: readonly LocatedValue<number>[];
  results: readonly LocatedValue<LocalPilotAsq3ResultZone>[];
}> {
  const scores: LocatedValue<number>[] = [];
  const results: LocatedValue<LocalPilotAsq3ResultZone>[] = [];
  for (const line of evidence) {
    const remainder = domainValueRemainder(line.text, domain);
    if (remainder === undefined) continue;

    let labelledScoreFound = false;
    SCORE_WITH_LABEL_PATTERN.lastIndex = 0;
    for (const scoreMatch of remainder.matchAll(SCORE_WITH_LABEL_PATTERN)) {
      labelledScoreFound = true;
      const score = boundedScore(scoreMatch[1]);
      if (score !== undefined) scores.push(located(score, line));
    }
    if (!labelledScoreFound) {
      const score = boundedScore(SCORE_ONLY_REMAINDER_PATTERN.exec(remainder)?.[1]);
      if (score !== undefined) scores.push(located(score, line));
    }

    for (const zone of ['on_schedule', 'above_cutoff', 'monitoring', 'below_cutoff'] as const) {
      if (RESULT_ZONE_PATTERNS[zone].test(remainder)) results.push(located(zone, line));
    }
  }
  return Object.freeze({ scores: Object.freeze(scores), results: Object.freeze(results) });
}

function domainValueRemainder(text: string, domain: LocalPilotAsq3Domain): string | undefined {
  SCORE_WITH_LABEL_PATTERN.lastIndex = 0;
  const labelledScore = SCORE_WITH_LABEL_PATTERN.exec(text);
  if (
    labelledScore !== null &&
    labelledScore.index > 0 &&
    isDomainAlias(text.slice(0, labelledScore.index), domain)
  ) {
    return text.slice(labelledScore.index);
  }

  for (const score of text.matchAll(SCORE_TOKEN_PATTERN)) {
    if (score.index === undefined || score.index === 0) continue;
    const remainder = text.slice(score.index);
    if (
      SCORE_ONLY_REMAINDER_PATTERN.test(remainder) &&
      isDomainAlias(text.slice(0, score.index), domain)
    ) {
      return remainder;
    }
  }
  return undefined;
}

function isDomainAlias(value: string, domain: LocalPilotAsq3Domain): boolean {
  const normalized = normalizeDomainLabel(value);
  return DOMAIN_ALIASES[domain].some((alias) => normalizeDomainLabel(alias) === normalized);
}

function normalizeDomainLabel(value: string): string {
  let normalized = value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .replace(/^(?:第)?\d{1,2}(?:项)?/u, '');
  let previous = '';
  while (normalized !== previous) {
    previous = normalized;
    normalized = normalized
      .replace(/^(?:能区|领域|评估项|评分项|项目)+/u, '')
      .replace(/(?:发展水平|能区|领域|能力|发展|评估项|评分项|domain|area|ability)+$/u, '');
  }
  return normalized;
}

function boundedScore(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 60 ? parsed : undefined;
}

function located<T extends string | number>(
  value: T,
  evidence: Pick<LocalAsq3OcrEvidenceLine, 'confidence' | 'page'>,
): LocatedValue<T> {
  return Object.freeze({ value, confidence: evidence.confidence, page: evidence.page });
}

function resolveCandidate<T extends string | number>(
  values: readonly LocatedValue<T>[],
  confidenceThreshold: number,
): LocalAsq3OcrCandidate<T> {
  if (values.length === 0) {
    return Object.freeze({ status: 'missing', confidence: null, locations: Object.freeze([]) });
  }
  const uniqueValues = [...new Set(values.map((value) => value.value))];
  const locations = boundedLocations(values);
  if (uniqueValues.length !== 1) {
    return Object.freeze({
      status: 'uncertain',
      confidence: aggregateConfidence(values),
      locations,
    });
  }
  const confidence = aggregateConfidence(values);
  return Object.freeze({
    status: confidence !== null && confidence >= confidenceThreshold ? 'suggested' : 'uncertain',
    value: uniqueValues[0]!,
    confidence,
    locations,
  });
}

function suggestedConfidenceThreshold(value: unknown): number {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return LOCAL_ASQ3_OCR_HIGH_CONFIDENCE;
  }
  const metadata = (value as Partial<OcrResult>).metadata;
  return metadata?.provider === 'macos-vision-ocr'
    ? LOCAL_ASQ3_OCR_MACOS_VISION_HIGH_CONFIDENCE
    : LOCAL_ASQ3_OCR_HIGH_CONFIDENCE;
}

function aggregateConfidence(values: readonly LocatedValue<string | number>[]): number | null {
  if (values.some((value) => value.confidence === null)) return null;
  const confidences = values.map((value) => value.confidence as number);
  if (confidences.length === 0) return null;
  return Math.round(Math.min(...confidences) * 100) / 100;
}

function boundedLocations(
  values: readonly LocatedValue<string | number>[],
): readonly LocalAsq3OcrLocation[] {
  const seen = new Set<string>();
  const locations: LocalAsq3OcrLocation[] = [];
  for (const value of values) {
    const key = String(value.page);
    if (seen.has(key)) continue;
    seen.add(key);
    locations.push(Object.freeze({ page: value.page }));
    if (locations.length >= MAX_RETURNED_LOCATIONS) break;
  }
  return Object.freeze(locations);
}

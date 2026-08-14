import type {
  RiskLevel,
  SafetyClassifier,
  SafetyPreCheckResult,
  StructuredSafetyClassification,
  TriggerCode,
} from './types.js';
import { RISK_LEVELS } from './types.js';

const PROVIDER_TRIGGER_PATTERN = /^[A-Z0-9][A-Z0-9_.:-]{0,79}$/u;
const MAX_PROVIDER_TRIGGERS = 32;

export class SafetyClassifierTimeoutError extends Error {
  public constructor(timeoutMs: number) {
    super(`Safety classifier timed out after ${timeoutMs}ms`);
    this.name = 'SafetyClassifierTimeoutError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRiskLevel(value: unknown): value is RiskLevel {
  return typeof value === 'string' && RISK_LEVELS.some((riskLevel) => riskLevel === value);
}

/**
 * Reduces provider output to an allowlist. Explanations and model reasoning are
 * deliberately neither accepted nor returned by the safety boundary.
 */
export function parseStructuredSafetyClassification(
  value: unknown,
): StructuredSafetyClassification {
  if (!isRecord(value)) {
    throw new Error('Safety classifier returned a non-object result');
  }
  if (!isRiskLevel(value['riskLevel'])) {
    throw new Error('Safety classifier returned an invalid riskLevel');
  }
  if (typeof value['isHealthRelated'] !== 'boolean') {
    throw new Error('Safety classifier returned an invalid isHealthRelated value');
  }
  if (!Array.isArray(value['triggerCodes'])) {
    throw new Error('Safety classifier returned invalid triggerCodes');
  }

  const rawTriggerCodes = value['triggerCodes'];
  if (rawTriggerCodes.length > MAX_PROVIDER_TRIGGERS) {
    throw new Error('Safety classifier returned too many triggerCodes');
  }
  const triggerCodes: TriggerCode[] = [];
  for (const triggerCode of rawTriggerCodes) {
    if (typeof triggerCode !== 'string' || !PROVIDER_TRIGGER_PATTERN.test(triggerCode)) {
      throw new Error('Safety classifier returned an invalid triggerCode');
    }
    triggerCodes.push(triggerCode);
  }

  if (value['riskLevel'] === 'non_health' && value['isHealthRelated']) {
    throw new Error('Safety classifier returned inconsistent health and risk fields');
  }

  return {
    riskLevel: value['riskLevel'],
    isHealthRelated: value['isHealthRelated'],
    triggerCodes: [...new Set(triggerCodes)],
  };
}

export async function runSafetyClassifier(
  classifier: SafetyClassifier,
  text: string,
  localResult: SafetyPreCheckResult,
  timeoutMs: number,
): Promise<StructuredSafetyClassification> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Safety classifier timeout must be a positive finite number');
  }

  const abortController = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => {
      abortController.abort();
      reject(new SafetyClassifierTimeoutError(timeoutMs));
    }, timeoutMs);
  });

  try {
    const rawResult: unknown = await Promise.race([
      classifier.classify({
        text,
        localResult,
        signal: abortController.signal,
      }),
      timeoutPromise,
    ]);
    return parseStructuredSafetyClassification(rawResult);
  } finally {
    if (timeout !== undefined) {
      clearTimeout(timeout);
    }
  }
}

export function createStaticSafetyClassifier(
  classification:
    | StructuredSafetyClassification
    | ((text: string) => StructuredSafetyClassification | Promise<StructuredSafetyClassification>),
): SafetyClassifier {
  return {
    async classify(input) {
      const result =
        typeof classification === 'function' ? await classification(input.text) : classification;
      return parseStructuredSafetyClassification(result);
    },
  };
}

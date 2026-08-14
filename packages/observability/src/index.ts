import { createHash } from 'node:crypto';

const ALLOWED_FIELDS = new Set([
  'timestamp',
  'level',
  'event',
  'correlationId',
  'householdId',
  'memberIdHash',
  'objectId',
  'provider',
  'operation',
  'durationMs',
  'status',
  'errorCode',
  'retryCount',
  'jobType',
  'ruleVersion',
  'riskLevel',
  'triggerCodes',
]);

const FORBIDDEN_KEY_FRAGMENT =
  /(message|text|prompt|transcript|document|filename|childname|externaluserid|token|secret|password|authorization|cookie)/i;
const MACHINE_VALUE_PATTERN = /^[-A-Za-z0-9._:@+/]{1,256}$/u;

export type SafeLogValue = string | number | boolean | null | readonly string[];
export type SafeLogRecord = Readonly<Record<string, SafeLogValue>>;

export function stableOpaqueHash(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 16);
}

export function toSafeLogRecord(input: Readonly<Record<string, unknown>>): SafeLogRecord {
  const output: Record<string, SafeLogValue> = {};

  for (const [key, value] of Object.entries(input)) {
    if (!ALLOWED_FIELDS.has(key) || FORBIDDEN_KEY_FRAGMENT.test(key)) continue;
    if (typeof value === 'string') {
      if (MACHINE_VALUE_PATTERN.test(value)) output[key] = value;
      continue;
    }
    if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      output[key] = value;
      continue;
    }
    if (
      Array.isArray(value) &&
      value.length <= 32 &&
      value.every((item) => typeof item === 'string' && MACHINE_VALUE_PATTERN.test(item))
    ) {
      output[key] = value;
    }
  }

  return output;
}

export interface SafeLogger {
  info(record: SafeLogRecord): void;
  warn(record: SafeLogRecord): void;
  error(record: SafeLogRecord): void;
}

export function createJsonLogger(
  sink: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
): SafeLogger {
  const write = (level: 'info' | 'warn' | 'error', record: SafeLogRecord): void => {
    const safe = toSafeLogRecord({
      ...record,
      level,
      timestamp: new Date().toISOString(),
    });
    sink(JSON.stringify(safe));
  };

  return {
    info: (record) => write('info', record),
    warn: (record) => write('warn', record),
    error: (record) => write('error', record),
  };
}

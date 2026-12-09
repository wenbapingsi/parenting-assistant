import { createHash } from 'node:crypto';
import type { PrincipalTransactionScope } from './index.js';
import { nullableText } from './local-pilot-child-resource-support.js';

export const LOCAL_PILOT_HOLDING_STATUSES = Object.freeze(['held', 'sold', 'gifted'] as const);

export const LOCAL_PILOT_HOLDING_FIELD_KEYS = Object.freeze([
  'holdingStatus',
  'purchaseChannel',
  'purchaseAmount',
  'purchaseCurrency',
] as const);

export type LocalPilotHoldingStatus = (typeof LOCAL_PILOT_HOLDING_STATUSES)[number];

export type LocalPilotHoldingFields = Readonly<{
  holdingStatus: LocalPilotHoldingStatus;
  purchaseChannel: string | null;
  purchaseAmount: string | null;
  purchaseCurrency: string | null;
}>;

export type LocalPilotDuplicateMatchStrength = 'strong' | 'weak';

export type LocalPilotDuplicateMatchReason =
  'equivalent_isbn' | 'barcode' | 'brand_and_model' | 'same_title' | 'same_name';

export const LOCAL_PILOT_DUPLICATE_CONFIRMATION_PATTERN = '^[A-Za-z0-9_-]{43}$';
const DUPLICATE_CONFIRMATION = new RegExp(LOCAL_PILOT_DUPLICATE_CONFIRMATION_PATTERN, 'u');
const CANONICAL_AMOUNT_PATTERN = /^(?:0|[1-9]\d{0,11})(?:\.\d{0,3}[1-9])?$/u;
const CURRENCY_PATTERN = /^[A-Z]{3}$/u;
const ISO_4217_CODES = new Set(Intl.supportedValuesOf('currency'));

export function resourceDuplicateConfirmation<Match>(
  kind: 'toy' | 'book',
  principal: PrincipalTransactionScope,
  attemptId: string,
  draft: unknown,
  matches: readonly Match[],
  matchId: (match: Match) => string,
): string | undefined {
  if (matches.length === 0) return undefined;
  // Hash the same versioned candidate projections returned by preflight, independent of row order.
  const ordered = [...matches].sort((left, right) => matchId(left).localeCompare(matchId(right)));
  return createHash('sha256')
    .update(
      JSON.stringify([
        'resource-duplicate-confirmation/v1',
        kind,
        principal,
        attemptId,
        draft,
        ordered,
      ]),
    )
    .digest('base64url');
}

export function normalizeResourceDuplicateConfirmation(
  candidate: Record<string, unknown>,
  validation: () => Error,
): string | undefined {
  const hasConsent = Object.hasOwn(candidate, 'createAnyway');
  if (hasConsent && candidate['createAnyway'] !== true) {
    throw validation();
  }
  if (!Object.hasOwn(candidate, 'duplicateConfirmation')) return undefined;
  const confirmation = candidate['duplicateConfirmation'];
  if (
    !hasConsent ||
    typeof confirmation !== 'string' ||
    !DUPLICATE_CONFIRMATION.test(confirmation)
  ) {
    throw validation();
  }
  return confirmation;
}

export function defaultHoldingFields(): LocalPilotHoldingFields {
  return Object.freeze({
    holdingStatus: 'held',
    purchaseChannel: null,
    purchaseAmount: null,
    purchaseCurrency: null,
  });
}

export function compatibleHoldingRecord(
  value: unknown,
  legacyKeys: readonly string[],
  validation: () => Error,
): Readonly<{ record: Record<string, unknown>; hasHoldingFields: boolean }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw validation();
  const record = value as Record<string, unknown>;
  const keys = Reflect.ownKeys(record);
  if (
    keys.some(
      (key) =>
        typeof key !== 'string' ||
        (!legacyKeys.includes(key) && !LOCAL_PILOT_HOLDING_FIELD_KEYS.includes(key as never)) ||
        Object.getOwnPropertyDescriptor(record, key)?.get !== undefined ||
        Object.getOwnPropertyDescriptor(record, key)?.set !== undefined,
    ) ||
    legacyKeys.some((key) => !Object.hasOwn(record, key))
  ) {
    throw validation();
  }
  const holdingCount = LOCAL_PILOT_HOLDING_FIELD_KEYS.filter((key) =>
    Object.hasOwn(record, key),
  ).length;
  if (holdingCount !== 0 && holdingCount !== LOCAL_PILOT_HOLDING_FIELD_KEYS.length) {
    throw validation();
  }
  return Object.freeze({ record, hasHoldingFields: holdingCount > 0 });
}

export function normalizeHoldingFields(
  value: Record<string, unknown>,
  validation: () => Error,
): LocalPilotHoldingFields {
  const holdingStatus = value['holdingStatus'];
  if (holdingStatus !== 'held' && holdingStatus !== 'sold' && holdingStatus !== 'gifted') {
    throw validation();
  }
  const purchaseChannel = nullableText(value['purchaseChannel'], 120, validation);
  const purchaseAmount = normalizePurchaseAmount(value['purchaseAmount'], validation);
  const purchaseCurrency = normalizePurchaseCurrency(value['purchaseCurrency'], validation);
  if ((purchaseAmount === null) !== (purchaseCurrency === null)) throw validation();
  return Object.freeze({
    holdingStatus,
    purchaseChannel,
    purchaseAmount,
    purchaseCurrency,
  });
}

export function normalizeHoldingStatus(
  value: unknown,
  validation: () => Error,
): LocalPilotHoldingStatus | undefined {
  if (value === undefined) return undefined;
  if (value !== 'held' && value !== 'sold' && value !== 'gifted') throw validation();
  return value;
}

export function normalizeResourceQuery(
  value: unknown,
  validation: () => Error,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw validation();
  const normalized = value.normalize('NFKC').trim().replace(/\s+/gu, ' ');
  if (normalized.length < 1 || Buffer.byteLength(normalized, 'utf8') > 160) throw validation();
  return normalized;
}

export function normalizedResourceSearchText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('und').replace(/\s+/gu, ' ').trim();
}

export function normalizedResourceIdentityText(value: string): string {
  return normalizedResourceSearchText(value).replace(/[\s._-]+/gu, '');
}

function normalizePurchaseAmount(value: unknown, validation: () => Error): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !CANONICAL_AMOUNT_PATTERN.test(value)) throw validation();
  return value;
}

function normalizePurchaseCurrency(value: unknown, validation: () => Error): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !CURRENCY_PATTERN.test(value) || !ISO_4217_CODES.has(value)) {
    throw validation();
  }
  return value;
}

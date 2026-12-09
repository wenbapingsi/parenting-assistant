import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';

import {
  FieldProtectionIntegrityError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { parseCanonicalLocalPilotChildProfileEnvelope } from './local-pilot-child-profiles.js';

const PAF2_MAGIC = Buffer.from('PAF2', 'ascii');
const PAF2_MINIMUM_BYTES = 4 + 1 + 1 + 12 + 16;
const PAF2_KEY_ID_MAX_BYTES = 31;
const PAF2_KEY_ID_PATTERN = /^[a-z][a-z0-9_-]{0,30}$/u;
const PROFILE_PROTECTION_PURPOSE = 'local-pilot-child-profile:v1';
const MAX_CIPHERTEXT_BYTES = 64 * 1024;
const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/u;

export const LOCAL_PILOT_RESOURCE_PAGE_MAX = 50;

export type ResourceErrors = Readonly<{
  persistence: () => Error;
  profileRequired: () => Error;
  validation: () => Error;
}>;

export type VersionedPayloadVariant<T> = Readonly<{
  version: number;
  schemaId: string;
  normalize: (value: unknown) => unknown;
  upgrade: (value: unknown) => T;
}>;

export type ProtectedRow = Readonly<{
  household_id: unknown;
  id: unknown;
  version: unknown;
  status?: unknown;
  payload_ciphertext: unknown;
  created_at: unknown;
  updated_at: unknown;
  archived_at?: unknown;
  retired_at?: unknown;
  occurred_on?: unknown;
  parent_id?: unknown;
}>;

export type ValidProtectedRow = Readonly<{
  householdId: string;
  id: string;
  version: number;
  status?: string;
  payloadCiphertext: Uint8Array;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  retiredAt?: string;
  occurredOn?: string;
  parentId?: string;
}>;

export function strictRepositoryOptions<T>(options: unknown, persistence: () => Error): T {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw persistence();
  }
  const keys = Reflect.ownKeys(options);
  if (
    keys.length !== 2 ||
    keys.some(
      (key) =>
        typeof key !== 'string' ||
        (key !== 'transactionPort' && key !== 'fieldProtector') ||
        !hasOwnDataProperty(options, key),
    )
  ) {
    throw persistence();
  }
  return options as T;
}

export function exactRecord(
  value: unknown,
  expectedKeys: readonly string[],
  validation: () => Error,
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw validation();
  const candidate = value as Record<string, unknown>;
  const ownKeys = Reflect.ownKeys(candidate);
  const actual = ownKeys.filter((key): key is string => typeof key === 'string').sort();
  const expected = [...expectedKeys].sort();
  if (
    actual.length !== ownKeys.length ||
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index]) ||
    actual.some((key) => !hasOwnDataProperty(candidate, key))
  ) {
    throw validation();
  }
  return candidate;
}

export function validPrincipal(value: unknown, validation: () => Error): PrincipalTransactionScope {
  const candidate = exactRecord(value, ['householdId', 'memberId'], validation);
  return Object.freeze({
    householdId: validOpaqueId(candidate['householdId'], validation),
    memberId: validOpaqueId(candidate['memberId'], validation),
  });
}

export function validOpaqueId(value: unknown, validation: () => Error): string {
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) throw validation();
  return value;
}

export function validIdempotencyKey(value: unknown, validation: () => Error): string {
  if (typeof value !== 'string' || !IDEMPOTENCY_PATTERN.test(value)) throw validation();
  return value;
}

export function validExpectedVersion(value: unknown, validation: () => Error): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 2_147_483_647) {
    throw validation();
  }
  return value as number;
}

export function validLimit(value: unknown, validation: () => Error): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 50) {
    throw validation();
  }
  return value as number;
}

export function normalizedText(
  value: unknown,
  minimumBytes: number,
  maximumBytes: number,
  validation: () => Error,
  allowLf = false,
): string {
  if (typeof value !== 'string' || hasControlCharacter(value, allowLf)) throw validation();
  const normalized = value.trim();
  const bytes = Buffer.from(normalized, 'utf8');
  try {
    if (
      bytes.byteLength < minimumBytes ||
      bytes.byteLength > maximumBytes ||
      bytes.toString('utf8') !== normalized
    ) {
      throw validation();
    }
    return normalized;
  } finally {
    bytes.fill(0);
  }
}

export function nullableText(
  value: unknown,
  maximumBytes: number,
  validation: () => Error,
  allowLf = false,
): string | null {
  return value === null ? null : normalizedText(value, 1, maximumBytes, validation, allowLf);
}

export function normalizedStringArray(
  value: unknown,
  maximumItems: number,
  maximumItemBytes: number,
  validation: () => Error,
): readonly string[] {
  if (!Array.isArray(value) || value.length > maximumItems) throw validation();
  const normalized = value.map((item) => normalizedText(item, 1, maximumItemBytes, validation));
  if (new Set(normalized).size !== normalized.length) throw validation();
  return Object.freeze(normalized);
}

export function validDate(value: unknown, validation: () => Error, allowFuture = false): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw validation();
  const [yearText, monthText, dayText] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    (!allowFuture && value > currentLocalCalendarDate())
  ) {
    throw validation();
  }
  return value;
}

export function nullableDate(value: unknown, validation: () => Error): string | null {
  return value === null ? null : validDate(value, validation);
}

export function nullableInteger(
  value: unknown,
  minimum: number,
  maximum: number,
  validation: () => Error,
): number | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw validation();
  }
  return value as number;
}

export function validInteger(
  value: unknown,
  minimum: number,
  maximum: number,
  validation: () => Error,
): number {
  const normalized = nullableInteger(value, minimum, maximum, validation);
  if (normalized === null) throw validation();
  return normalized;
}

export function nullableHttpsUrl(value: unknown, validation: () => Error): string | null {
  if (value === null) return null;
  const normalized = normalizedText(value, 1, 2_048, validation);
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw validation();
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') throw validation();
  return normalizedText(url.toString(), 1, 2_048, validation);
}

export function postgresErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || Array.isArray(error)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(error, 'code');
  return descriptor !== undefined && typeof descriptor.value === 'string'
    ? descriptor.value
    : undefined;
}

export async function requireOccurredOnWithinConfirmedProfile(
  transaction: Queryable,
  protector: FieldProtector,
  principal: PrincipalTransactionScope,
  occurredOn: string,
  errors: ResourceErrors,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const result = await transaction.query<{
      household_id: unknown;
      version: unknown;
      profile_ciphertext: unknown;
      updated_at?: unknown;
      confirmed_at?: unknown;
    }>(
      `SELECT household_id, version, profile_ciphertext, updated_at, confirmed_at
       FROM local_pilot_child_profile_revisions
       WHERE household_id = $1 AND status = 'confirmed'`,
      [principal.householdId],
    );
    signal?.throwIfAborted();
    if (result.rowCount !== 1 || result.rows.length !== 1) throw errors.profileRequired();
    const row = result.rows[0];
    if (row?.household_id !== principal.householdId) throw errors.persistence();
    const version = storedPositiveInteger(row?.version, errors.persistence);
    const ciphertext = validPaf2(row?.profile_ciphertext, 16 * 1024, errors.persistence);
    const plaintext = await protector.revealString(ciphertext, {
      purpose: PROFILE_PROTECTION_PURPOSE,
      householdId: principal.householdId,
      recordId: `${principal.householdId}:${version}`,
      fieldName: 'profile',
    });
    signal?.throwIfAborted();
    const parsed: unknown = JSON.parse(plaintext);
    let observedAtFallback = '';
    if (Array.isArray(parsed) && parsed[0] === 1) {
      const updatedAt = canonicalTimestamp(row.updated_at, errors.persistence);
      const confirmedAt = canonicalTimestamp(row.confirmed_at, errors.persistence);
      if (confirmedAt > updatedAt) throw errors.persistence();
      observedAtFallback = confirmedAt.slice(0, 10);
    }
    const profile = parseCanonicalLocalPilotChildProfileEnvelope(plaintext, observedAtFallback);
    const birthDate = profile.birthDate;
    if (occurredOn < birthDate || occurredOn > currentLocalCalendarDate()) {
      throw errors.validation();
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (
      sameErrorKind(error, errors.profileRequired) ||
      sameErrorKind(error, errors.validation) ||
      sameErrorKind(error, errors.persistence)
    ) {
      throw error;
    }
    if (error instanceof FieldProtectionIntegrityError) throw errors.persistence();
    throw errors.persistence();
  }
}

export async function protectPayload(
  protector: FieldProtector,
  schemaId: string,
  purpose: string,
  householdId: string,
  recordId: string,
  payload: unknown,
  persistence: () => Error,
): Promise<Uint8Array> {
  return await protectVersionedPayload(
    protector,
    1,
    schemaId,
    purpose,
    householdId,
    recordId,
    payload,
    persistence,
  );
}

export async function protectVersionedPayload(
  protector: FieldProtector,
  version: number,
  schemaId: string,
  purpose: string,
  householdId: string,
  recordId: string,
  payload: unknown,
  persistence: () => Error,
): Promise<Uint8Array> {
  try {
    if (!Number.isSafeInteger(version) || version < 1 || version > 2_147_483_647) {
      throw persistence();
    }
    const plaintext = JSON.stringify([version, schemaId, payload]);
    return validPaf2(
      await protector.protectString(plaintext, protectionContext(purpose, householdId, recordId)),
      MAX_CIPHERTEXT_BYTES,
      persistence,
    );
  } catch (error) {
    if (sameErrorKind(error, persistence)) throw error;
    throw persistence();
  }
}

export async function revealPayload<T>(
  protector: FieldProtector,
  schemaId: string,
  purpose: string,
  row: ValidProtectedRow,
  normalize: (value: unknown) => T,
  persistence: () => Error,
  signal?: AbortSignal,
): Promise<T> {
  return await revealVersionedPayload(
    protector,
    purpose,
    row,
    [
      Object.freeze({
        version: 1,
        schemaId,
        normalize,
        upgrade: (value: unknown) => value as T,
      }),
    ],
    persistence,
    signal,
  );
}

export async function revealVersionedPayload<T>(
  protector: FieldProtector,
  purpose: string,
  row: ValidProtectedRow,
  variants: readonly VersionedPayloadVariant<T>[],
  persistence: () => Error,
  signal?: AbortSignal,
): Promise<T> {
  try {
    const plaintext = await protector.revealString(
      row.payloadCiphertext,
      protectionContext(purpose, row.householdId, row.id),
    );
    signal?.throwIfAborted();
    const parsed: unknown = JSON.parse(plaintext);
    if (!Array.isArray(parsed) || parsed.length !== 3) throw persistence();
    const variant = variants.find(
      ({ version, schemaId }) => parsed[0] === version && parsed[1] === schemaId,
    );
    if (variant === undefined) throw persistence();
    const normalized = variant.normalize(parsed[2]);
    if (JSON.stringify([variant.version, variant.schemaId, normalized]) !== plaintext) {
      throw persistence();
    }
    return variant.upgrade(normalized);
  } catch (error) {
    signal?.throwIfAborted();
    if (sameErrorKind(error, persistence)) throw error;
    throw persistence();
  }
}

export function validProtectedRow(
  row: ProtectedRow | undefined,
  householdId: string,
  persistence: () => Error,
  expectedParentId?: string,
): ValidProtectedRow {
  if (row === undefined || row.household_id !== householdId) throw persistence();
  const id = storedOpaqueId(row.id, persistence);
  const version = storedPositiveInteger(row.version, persistence);
  const createdAt = canonicalTimestamp(row.created_at, persistence);
  const updatedAt = canonicalTimestamp(row.updated_at, persistence);
  const status = row.status === undefined ? undefined : storedText(row.status, persistence);
  const archivedAt = optionalTimestamp(row.archived_at, persistence);
  const retiredAt = optionalTimestamp(row.retired_at, persistence);
  const occurredOn =
    row.occurred_on === undefined ? undefined : storedDate(row.occurred_on, persistence);
  const parentId =
    row.parent_id === undefined ? undefined : storedOpaqueId(row.parent_id, persistence);
  if (
    updatedAt < createdAt ||
    (archivedAt !== undefined && (archivedAt < createdAt || archivedAt > updatedAt)) ||
    (retiredAt !== undefined && (retiredAt < createdAt || retiredAt > updatedAt)) ||
    (expectedParentId !== undefined && parentId !== expectedParentId)
  ) {
    throw persistence();
  }
  return Object.freeze({
    householdId,
    id,
    version,
    ...(status === undefined ? {} : { status }),
    payloadCiphertext: validPaf2(row.payload_ciphertext, MAX_CIPHERTEXT_BYTES, persistence),
    createdAt,
    updatedAt,
    ...(archivedAt === undefined ? {} : { archivedAt }),
    ...(retiredAt === undefined ? {} : { retiredAt }),
    ...(occurredOn === undefined ? {} : { occurredOn }),
    ...(parentId === undefined ? {} : { parentId }),
  });
}

export function encodeCursor(row: Pick<ValidProtectedRow, 'createdAt' | 'id'>): string {
  return Buffer.from(JSON.stringify([row.createdAt, row.id]), 'utf8').toString('base64url');
}

export function decodeCursor(
  value: unknown,
  validation: () => Error,
): Readonly<{ createdAt: string; id: string }> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length < 8 || value.length > 256) throw validation();
  try {
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) throw validation();
    const parsed: unknown = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 2) throw validation();
    const createdAt: unknown = (parsed as readonly unknown[])[0];
    const id: unknown = (parsed as readonly unknown[])[1];
    if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) throw validation();
    return Object.freeze({
      createdAt: new Date(createdAt).toISOString(),
      id: validOpaqueId(id, validation),
    });
  } catch (error) {
    if (sameErrorKind(error, validation)) throw error;
    throw validation();
  }
}

export function decodeEventCursor(
  value: unknown,
  validation: () => Error,
): Readonly<{ occurredOn: string; createdAt: string; id: string }> | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length < 8 || value.length > 256) throw validation();
  try {
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) throw validation();
    const parsed: unknown = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 3) throw validation();
    const occurredOn = validDate(parsed[0], validation);
    const createdAt: unknown = parsed[1];
    const id: unknown = parsed[2];
    if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) throw validation();
    return Object.freeze({
      occurredOn,
      createdAt: new Date(createdAt).toISOString(),
      id: validOpaqueId(id, validation),
    });
  } catch (error) {
    if (sameErrorKind(error, validation)) throw error;
    throw validation();
  }
}

export function pageRows<T>(
  rows: readonly ValidProtectedRow[],
  limit: number,
  mapped: readonly T[],
): Readonly<{ items: readonly T[]; nextCursor?: string }> {
  const hasMore = rows.length > limit;
  const visibleRows = hasMore ? rows.slice(0, limit) : rows;
  const items = hasMore ? mapped.slice(0, limit) : mapped;
  const last = visibleRows.at(-1);
  return Object.freeze({
    items: Object.freeze([...items]),
    ...(hasMore && last !== undefined ? { nextCursor: encodeCursor(last) } : {}),
  });
}

export function pageEventRows<T>(
  rows: readonly ValidProtectedRow[],
  limit: number,
  mapped: readonly T[],
  persistence: () => Error,
): Readonly<{ items: readonly T[]; nextCursor?: string }> {
  const hasMore = rows.length > limit;
  const visibleRows = hasMore ? rows.slice(0, limit) : rows;
  const items = hasMore ? mapped.slice(0, limit) : mapped;
  const last = visibleRows.at(-1);
  let nextCursor: string | undefined;
  if (hasMore && last !== undefined) {
    if (last.occurredOn === undefined) throw persistence();
    nextCursor = Buffer.from(
      JSON.stringify([last.occurredOn, last.createdAt, last.id]),
      'utf8',
    ).toString('base64url');
  }
  return Object.freeze({
    items: Object.freeze([...items]),
    ...(nextCursor === undefined ? {} : { nextCursor }),
  });
}

export function protectionContext(
  purpose: string,
  householdId: string,
  recordId: string,
): FieldProtectionContext {
  return Object.freeze({ purpose, householdId, recordId, fieldName: 'payload' });
}

function validPaf2(value: unknown, maximum: number, persistence: () => Error): Uint8Array {
  if (!(value instanceof Uint8Array)) throw persistence();
  const envelope = Buffer.from(value);
  const keyIdLength = envelope[4];
  if (
    envelope.byteLength < PAF2_MINIMUM_BYTES ||
    envelope.byteLength > maximum ||
    !envelope.subarray(0, PAF2_MAGIC.byteLength).equals(PAF2_MAGIC) ||
    keyIdLength === undefined ||
    keyIdLength < 1 ||
    keyIdLength > PAF2_KEY_ID_MAX_BYTES ||
    envelope.byteLength < 4 + 1 + keyIdLength + 12 + 16
  ) {
    throw persistence();
  }
  const keyId = envelope.subarray(5, 5 + keyIdLength).toString('ascii');
  if (!PAF2_KEY_ID_PATTERN.test(keyId)) throw persistence();
  return new Uint8Array(envelope);
}

function storedOpaqueId(value: unknown, persistence: () => Error): string {
  if (typeof value !== 'string' || !OPAQUE_ID_PATTERN.test(value)) throw persistence();
  return value;
}

function storedPositiveInteger(value: unknown, persistence: () => Error): number {
  const number = typeof value === 'string' ? Number(value) : value;
  if (
    !Number.isSafeInteger(number) ||
    (number as number) < 1 ||
    (number as number) > 2_147_483_647
  ) {
    throw persistence();
  }
  return number as number;
}

function storedText(value: unknown, persistence: () => Error): string {
  if (typeof value !== 'string' || value.length < 1 || /\p{Cc}/u.test(value)) throw persistence();
  return value;
}

function storedDate(value: unknown, persistence: () => Error): string {
  const normalized =
    value instanceof Date
      ? storedDriverDate(value, persistence)
      : typeof value === 'string'
        ? value
        : undefined;
  if (normalized === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(normalized)) {
    throw persistence();
  }
  const [yearText, monthText, dayText] = normalized.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw persistence();
  }
  return normalized;
}

/** node-postgres materializes PostgreSQL `date` values at local midnight. */
function storedDriverDate(value: Date, persistence: () => Error): string {
  if (
    Number.isNaN(value.valueOf()) ||
    value.getHours() !== 0 ||
    value.getMinutes() !== 0 ||
    value.getSeconds() !== 0 ||
    value.getMilliseconds() !== 0
  ) {
    throw persistence();
  }
  return [
    String(value.getFullYear()).padStart(4, '0'),
    String(value.getMonth() + 1).padStart(2, '0'),
    String(value.getDate()).padStart(2, '0'),
  ].join('-');
}

function canonicalTimestamp(value: unknown, persistence: () => Error): string {
  if (!(value instanceof Date) || Number.isNaN(value.valueOf())) throw persistence();
  return value.toISOString();
}

function optionalTimestamp(value: unknown, persistence: () => Error): string | undefined {
  return value === undefined || value === null ? undefined : canonicalTimestamp(value, persistence);
}

function hasControlCharacter(value: string, allowLf: boolean): boolean {
  for (const character of value) {
    const code = character.codePointAt(0);
    if (
      code !== undefined &&
      ((code <= 0x1f && !(allowLf && code === 0x0a)) || (code >= 0x7f && code <= 0x9f))
    ) {
      return true;
    }
  }
  return false;
}

function currentLocalCalendarDate(): string {
  const now = new Date();
  return [
    String(now.getFullYear()).padStart(4, '0'),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const property = Object.getOwnPropertyDescriptor(value, key);
  return property !== undefined && Object.hasOwn(property, 'value');
}

function sameErrorKind(error: unknown, factory: () => Error): error is Error {
  return error instanceof Error && error.constructor === factory().constructor;
}

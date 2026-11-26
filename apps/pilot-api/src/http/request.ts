import type { FastifyRequest } from 'fastify';

import { PilotApiError } from './errors.js';
import { rawHeaderValues } from './transport.js';

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

export const UUID_V7_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export function requiredRecordString(
  record: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number,
): string {
  const value = record[key];
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    value.length < minimum ||
    value.length > maximum
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

export function optionalRecordString(
  record: Record<string, unknown>,
  key: string,
  minimum: number,
  maximum: number,
): string | undefined {
  if (!Object.hasOwn(record, key)) return undefined;
  return requiredRecordString(record, key, minimum, maximum);
}

export function requiredBodyTrue(request: FastifyRequest, key: string): true {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  if ((request.body as Record<string, unknown>)[key] !== true) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return true;
}

export function requiredResourceId(request: FastifyRequest, key: string): string {
  const id = requestParameter(request, key);
  if (!UUID_V7_PATTERN.test(id)) {
    throw new PilotApiError(404, 'not_found', 'Resource not found');
  }
  return id;
}

export function requiredExactBody(
  request: FastifyRequest,
  keys: readonly string[],
): Record<string, unknown> {
  try {
    return exactPlainDataRecord(request.body, keys);
  } catch {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
}

export function requiredMatchingBodyIdempotencyKey(
  request: FastifyRequest,
  body: Record<string, unknown>,
): string {
  const headerKey = requiredCanonicalIdempotencyKey(request);
  if (body['idempotencyKey'] !== headerKey) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return headerKey;
}

export function optionalBodyString(
  request: FastifyRequest,
  key: string,
  minimum: number,
  maximum: number,
): string | undefined {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const body = request.body as Record<string, unknown>;
  if (!Object.hasOwn(body, key)) return undefined;
  const value = body[key];
  if (typeof value !== 'string' || value.length < minimum || value.length > maximum) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

export function requiredCanonicalIdempotencyKey(request: FastifyRequest): string {
  const values = rawHeaderValues(request, 'idempotency-key');
  const value = values[0];
  if (values.length !== 1 || value === undefined || !IDEMPOTENCY_KEY_PATTERN.test(value)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const decoded = Buffer.from(value, 'base64url');
  try {
    if (decoded.byteLength !== 32 || decoded.toString('base64url') !== value) {
      throw new PilotApiError(400, 'invalid_request', 'Request rejected');
    }
  } finally {
    decoded.fill(0);
  }
  return value;
}

export function requiredBodyString(
  request: FastifyRequest,
  key: string,
  minimum: number,
  maximum: number,
): string {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const value = (request.body as Record<string, unknown>)[key];
  if (typeof value !== 'string' || value.length < minimum || value.length > maximum) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value;
}

export function requiredBodyInteger(
  request: FastifyRequest,
  key: string,
  minimum: number,
  maximum: number,
): number {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const value = (request.body as Record<string, unknown>)[key];
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return value as number;
}

export function requiredBodyBoolean(
  request: FastifyRequest,
  key: string,
  expected: boolean,
): boolean {
  if (typeof request.body !== 'object' || request.body === null || Array.isArray(request.body)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const value = (request.body as Record<string, unknown>)[key];
  if (value !== expected) throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  return value;
}

export function requestParameter(request: FastifyRequest, name: string): string {
  if (typeof request.params !== 'object' || request.params === null) return '';
  const value = (request.params as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : '';
}

export function isCanonicalIsoInstant(value: string): boolean {
  const milliseconds = Date.parse(value);
  return Number.isSafeInteger(milliseconds) && new Date(milliseconds).toISOString() === value;
}

export function exactPlainDataRecord(
  value: unknown,
  allowedKeys: readonly string[],
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Local pilot API input is invalid');
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  const keys = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    keys.some(
      (key) =>
        typeof key !== 'string' || !allowedKeys.includes(key) || !hasOwnDataProperty(value, key),
    )
  ) {
    throw new TypeError('Local pilot API input is invalid');
  }
  return value as Record<string, unknown>;
}

function hasOwnDataProperty(value: object, key: PropertyKey): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value');
}

export function isCanonicalCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const instant = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(instant.valueOf()) && instant.toISOString().slice(0, 10) === value;
}

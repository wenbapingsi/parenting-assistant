import type { FastifyRequest } from 'fastify';
import { PilotApiError } from '../http/errors.js';
import {
  requiredBodyInteger,
  requiredExactBody,
  requiredMatchingBodyIdempotencyKey,
} from '../http/request.js';

export function requiredResourceListQuery(request: FastifyRequest): Readonly<{
  status?: 'active' | 'archived';
  holdingStatus?: 'held' | 'sold' | 'gifted';
  query?: string;
  cursor?: string;
  limit?: number;
}> {
  if (typeof request.query !== 'object' || request.query === null || Array.isArray(request.query)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  // Fastify/Ajv has already enforced the route's closed query schema. Its
  // query parser may expose validated values through a parser-specific
  // prototype, so read only the three schema-owned names instead of applying
  // the stricter plain-body object identity check.
  const query = request.query as Record<string, unknown>;
  const status = query['status'];
  const holdingStatus = query['holdingStatus'];
  const resourceQuery = query['query'];
  const cursor = query['cursor'];
  const limit = query['limit'];
  if (
    (status !== undefined && status !== 'active' && status !== 'archived') ||
    (holdingStatus !== undefined &&
      holdingStatus !== 'held' &&
      holdingStatus !== 'sold' &&
      holdingStatus !== 'gifted') ||
    (resourceQuery !== undefined &&
      (typeof resourceQuery !== 'string' ||
        resourceQuery.trim().length < 1 ||
        resourceQuery.length > 160)) ||
    (cursor !== undefined &&
      (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 512)) ||
    (limit !== undefined &&
      (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 50))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    ...(status === undefined ? {} : { status }),
    ...(holdingStatus === undefined ? {} : { holdingStatus }),
    ...(resourceQuery === undefined ? {} : { query: resourceQuery }),
    ...(cursor === undefined ? {} : { cursor }),
    ...(limit === undefined ? {} : { limit: limit as number }),
  });
}

export function requiredEventListQuery(
  request: FastifyRequest,
): Readonly<{ cursor?: string; limit?: number }> {
  if (typeof request.query !== 'object' || request.query === null || Array.isArray(request.query)) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  const query = request.query as Record<string, unknown>;
  const cursor = query['cursor'];
  const limit = query['limit'];
  if (
    (cursor !== undefined &&
      (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 512)) ||
    (limit !== undefined &&
      (!Number.isSafeInteger(limit) || (limit as number) < 1 || (limit as number) > 50))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return Object.freeze({
    ...(cursor === undefined ? {} : { cursor }),
    ...(limit === undefined ? {} : { limit: limit as number }),
  });
}

export function requiredResourceCreate<T>(
  request: FastifyRequest,
  dataKey: 'toy' | 'book',
): Readonly<{
  idempotencyKey: string;
  data: T;
  createAnyway?: true;
  duplicateConfirmation?: string;
}> {
  const keys = ['idempotencyKey', dataKey];
  if (typeof request.body === 'object' && request.body !== null) {
    if (Object.hasOwn(request.body, 'createAnyway')) keys.push('createAnyway');
    if (Object.hasOwn(request.body, 'duplicateConfirmation')) keys.push('duplicateConfirmation');
  }
  const body = requiredExactBody(request, keys);
  const hasConsent = Object.hasOwn(body, 'createAnyway');
  const duplicateConfirmation = body['duplicateConfirmation'];
  if (
    (hasConsent && body['createAnyway'] !== true) ||
    (Object.hasOwn(body, 'duplicateConfirmation') &&
      (!hasConsent || typeof duplicateConfirmation !== 'string'))
  ) {
    throw new PilotApiError(400, 'invalid_request', 'Request rejected');
  }
  return {
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    data: body[dataKey] as T,
    ...(hasConsent ? { createAnyway: true as const } : {}),
    ...(Object.hasOwn(body, 'duplicateConfirmation') && typeof duplicateConfirmation === 'string'
      ? { duplicateConfirmation }
      : {}),
  };
}

export function requiredNestedCreate<T>(
  request: FastifyRequest,
  dataKey: string,
): Readonly<{ idempotencyKey: string; data: T }> {
  const body = requiredExactBody(request, ['idempotencyKey', dataKey]);
  return Object.freeze({
    idempotencyKey: requiredMatchingBodyIdempotencyKey(request, body),
    data: body[dataKey] as T,
  });
}

export function requiredNestedUpdate<T>(
  request: FastifyRequest,
  dataKey: string,
): Readonly<{ expectedVersion: number; data: T }> {
  const body = requiredExactBody(request, ['expectedVersion', dataKey]);
  return Object.freeze({
    expectedVersion: requiredBodyInteger(request, 'expectedVersion', 1, 2_147_483_647),
    data: body[dataKey] as T,
  });
}

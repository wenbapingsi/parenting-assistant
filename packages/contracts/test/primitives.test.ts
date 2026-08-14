import { describe, expect, it } from 'vitest';

import {
  ApiErrorSchema,
  ConfirmationPolicySchema,
  ConfirmationStateSchema,
  CorrelationIdSchema,
  JsonValueSchema,
  OpaqueIdSchema,
  PaginationMetadataSchema,
  PaginationRequestSchema,
  UtcTimestampSchema,
  VisibilitySchema,
} from '../src/index.js';

const ID = '01890f3e-6b4a-7cc1-98c8-31a2f48c0123';

describe('shared primitive contracts', () => {
  it('accepts only canonical opaque UUIDv7 identifiers', () => {
    expect(OpaqueIdSchema.safeParse(ID).success).toBe(true);
    expect(CorrelationIdSchema.safeParse(ID).success).toBe(true);
    expect(OpaqueIdSchema.safeParse('550e8400-e29b-41d4-a716-446655440000').success).toBe(false);
    expect(OpaqueIdSchema.safeParse(ID.toUpperCase()).success).toBe(false);
    expect(OpaqueIdSchema.safeParse('member-1').success).toBe(false);
  });

  it('accepts real UTC instants and rejects offsets or normalized invalid dates', () => {
    expect(UtcTimestampSchema.safeParse('2024-02-29T23:59:59Z').success).toBe(true);
    expect(UtcTimestampSchema.safeParse('2024-02-29T23:59:59.123456Z').success).toBe(true);
    expect(UtcTimestampSchema.safeParse('2023-02-29T10:00:00Z').success).toBe(false);
    expect(UtcTimestampSchema.safeParse('2024-01-01T08:00:00+08:00').success).toBe(false);
    expect(UtcTimestampSchema.safeParse('2024-01-01T24:00:00Z').success).toBe(false);
  });

  it('uses closed visibility and confirmation value sets', () => {
    expect(VisibilitySchema.safeParse('member_private').success).toBe(true);
    expect(VisibilitySchema.safeParse('public').success).toBe(false);
    expect(ConfirmationStateSchema.safeParse('pending').success).toBe(true);
    expect(ConfirmationStateSchema.safeParse('silently_approved').success).toBe(false);
    expect(ConfirmationPolicySchema.safeParse('immediate_safety').success).toBe(true);
  });

  it('strictly validates pagination consistency', () => {
    expect(PaginationRequestSchema.parse({})).toEqual({ limit: 25 });
    expect(PaginationRequestSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(PaginationRequestSchema.safeParse({ limit: 20, offset: 3 }).success).toBe(false);
    expect(
      PaginationMetadataSchema.safeParse({ nextCursor: 'YWJjZGVmZ2g', hasMore: true }).success,
    ).toBe(true);
    expect(PaginationMetadataSchema.safeParse({ nextCursor: null, hasMore: true }).success).toBe(
      false,
    );
  });

  it('rejects non-JSON values and unknown API error fields', () => {
    expect(JsonValueSchema.safeParse({ nested: [1, true, null] }).success).toBe(true);
    expect(JsonValueSchema.safeParse({ missing: undefined }).success).toBe(false);
    expect(JsonValueSchema.safeParse(Number.POSITIVE_INFINITY).success).toBe(false);

    const error = {
      code: 'forbidden',
      message: 'Denied',
      correlationId: ID,
    };
    expect(ApiErrorSchema.safeParse(error).success).toBe(true);
    expect(ApiErrorSchema.safeParse({ ...error, stack: 'secret' }).success).toBe(false);
    expect(ApiErrorSchema.safeParse({ ...error, code: 'whatever' }).success).toBe(false);
  });
});

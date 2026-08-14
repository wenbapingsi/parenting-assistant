import { z } from 'zod';

/** Canonical UUIDv7. UUIDv7 keeps IDs opaque while preserving creation-time ordering. */
export const OPAQUE_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const OpaqueIdSchema = z
  .string()
  .regex(OPAQUE_ID_PATTERN, 'Expected a canonical lowercase UUIDv7')
  .brand<'OpaqueId'>();

export type OpaqueId = z.infer<typeof OpaqueIdSchema>;

export const CorrelationIdSchema = z
  .string()
  .regex(OPAQUE_ID_PATTERN, 'Expected a canonical lowercase UUIDv7 correlation ID')
  .brand<'CorrelationId'>();

export type CorrelationId = z.infer<typeof CorrelationIdSchema>;

const UTC_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;

function isRealUtcTimestamp(value: string): boolean {
  const match = UTC_TIMESTAMP_PATTERN.exec(value);
  if (match === null) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const millisecond = Number((match[7] ?? '').padEnd(3, '0').slice(0, 3));

  if (year < 1000 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }

  const parsed = new Date(0);
  parsed.setUTCFullYear(year, month - 1, day);
  parsed.setUTCHours(hour, minute, second, millisecond);

  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day &&
    parsed.getUTCHours() === hour &&
    parsed.getUTCMinutes() === minute &&
    parsed.getUTCSeconds() === second
  );
}

export const UtcTimestampSchema = z
  .string()
  .refine(isRealUtcTimestamp, 'Expected a real ISO-8601 UTC timestamp ending in Z')
  .brand<'UtcTimestamp'>();

/** Compatibility aliases use the same strict UTC boundary. */
export const UtcDateTimeSchema = UtcTimestampSchema;
export const UTCDateTimeSchema = UtcTimestampSchema;
export type UtcTimestamp = z.infer<typeof UtcTimestampSchema>;

export const VISIBILITY_SCOPES = [
  'household_shared',
  'member_private',
  'explicitly_shared',
  'system_internal',
] as const;

export const VisibilitySchema = z.enum(VISIBILITY_SCOPES);
export const VisibilityScopeSchema = VisibilitySchema;
export type Visibility = z.infer<typeof VisibilitySchema>;
export type VisibilityScope = Visibility;

export const CONFIRMATION_STATES = [
  'not_required',
  'pending',
  'confirmed',
  'rejected',
  'expired',
  'revoked',
] as const;

export const ConfirmationStateSchema = z.enum(CONFIRMATION_STATES);
export type ConfirmationState = z.infer<typeof ConfirmationStateSchema>;

export const CONFIRMATION_POLICIES = [
  'auto_apply',
  'family_steward_review',
  'immediate_safety',
] as const;

export const ConfirmationPolicySchema = z.enum(CONFIRMATION_POLICIES);
export type ConfirmationPolicy = z.infer<typeof ConfirmationPolicySchema>;

export const ERROR_CODES = [
  'invalid_request',
  'unauthenticated',
  'forbidden',
  'not_found',
  'conflict',
  'stale_version',
  'rate_limited',
  'payload_too_large',
  'dependency_unavailable',
  'internal_error',
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema),
  ]),
);

export const JsonObjectSchema: z.ZodType<JsonObject> = z.record(z.string(), JsonValueSchema);

export const ApiErrorSchema = z
  .object({
    code: ErrorCodeSchema,
    message: z.string().trim().min(1).max(500),
    correlationId: CorrelationIdSchema,
    details: JsonObjectSchema.optional(),
  })
  .strict();

export type ApiError = z.infer<typeof ApiErrorSchema>;

export const CursorSchema = z
  .string()
  .min(8)
  .max(1024)
  .regex(/^[A-Za-z0-9_-]+$/, 'Expected an opaque base64url cursor')
  .brand<'Cursor'>();

export type Cursor = z.infer<typeof CursorSchema>;

export const PageSizeSchema = z.number().int().min(1).max(100);

export const PaginationRequestSchema = z
  .object({
    cursor: CursorSchema.optional(),
    limit: PageSizeSchema.default(25),
  })
  .strict();

export type PaginationRequest = z.infer<typeof PaginationRequestSchema>;

export const PaginationMetadataSchema = z
  .object({
    nextCursor: CursorSchema.nullable(),
    hasMore: z.boolean(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.hasMore !== (value.nextCursor !== null)) {
      context.addIssue({
        code: 'custom',
        path: ['nextCursor'],
        message: 'nextCursor must be present exactly when hasMore is true',
      });
    }
  });

export type PaginationMetadata = z.infer<typeof PaginationMetadataSchema>;

export function paginatedResponseSchema<const ItemSchema extends z.ZodType>(
  itemSchema: ItemSchema,
) {
  return z
    .object({
      items: z.array(itemSchema),
      page: PaginationMetadataSchema,
    })
    .strict();
}

export const OptimisticVersionSchema = z.number().int().min(1).max(2_147_483_647);
export type OptimisticVersion = z.infer<typeof OptimisticVersionSchema>;

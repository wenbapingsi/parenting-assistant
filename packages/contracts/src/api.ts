import { z } from 'zod';

import { AgentDecisionSchema } from './agent.js';
import { ApiErrorSchema, CorrelationIdSchema, OpaqueIdSchema } from './primitives.js';

export const ASSIST_API_SCHEMA_VERSION = '1' as const;

export const AssistInputSchema = z
  .object({
    text: z.string().trim().min(1).max(100_000),
    channelEventId: OpaqueIdSchema.optional(),
  })
  .strict();

export type AssistInput = z.infer<typeof AssistInputSchema>;

export const AssistRequestSchema = z
  .object({
    schemaVersion: z.literal(ASSIST_API_SCHEMA_VERSION),
    correlationId: CorrelationIdSchema,
    householdId: OpaqueIdSchema,
    memberId: OpaqueIdSchema,
    input: AssistInputSchema,
  })
  .strict();

export const ApiAssistRequestSchema = AssistRequestSchema;
export type AssistRequest = z.infer<typeof AssistRequestSchema>;
export type ApiAssistRequest = AssistRequest;

export const AssistSuccessResponseSchema = z
  .object({
    schemaVersion: z.literal(ASSIST_API_SCHEMA_VERSION),
    correlationId: CorrelationIdSchema,
    ok: z.literal(true),
    decision: AgentDecisionSchema,
  })
  .strict();

export const AssistErrorResponseSchema = z
  .object({
    schemaVersion: z.literal(ASSIST_API_SCHEMA_VERSION),
    correlationId: CorrelationIdSchema,
    ok: z.literal(false),
    error: ApiErrorSchema,
  })
  .strict()
  .superRefine((response, context) => {
    if (response.error.correlationId !== response.correlationId) {
      context.addIssue({
        code: 'custom',
        path: ['error', 'correlationId'],
        message: 'Error and response correlation IDs must match',
      });
    }
  });

export const AssistResponseSchema = z.union([
  AssistSuccessResponseSchema,
  AssistErrorResponseSchema,
]);

export const ApiAssistResponseSchema = AssistResponseSchema;
export type AssistResponse = z.infer<typeof AssistResponseSchema>;
export type ApiAssistResponse = AssistResponse;

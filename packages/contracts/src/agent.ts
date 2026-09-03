import { z } from 'zod';

import {
  ConfirmationPolicySchema,
  JsonObjectSchema,
  JsonValueSchema,
  OpaqueIdSchema,
  VisibilitySchema,
} from './primitives.js';

export const AGENT_DECISION_SCHEMA_VERSION = '1' as const;

export const AGENT_INTENTS = [
  'consultation',
  'health_description',
  'document_submission',
  'record',
  'query_memory',
  'create_plan',
  'set_reminder',
  'correction',
  'privacy_request',
  'emotional_support',
  'unknown',
] as const;

export const AgentIntentSchema = z.enum(AGENT_INTENTS);
export type AgentIntent = z.infer<typeof AgentIntentSchema>;

export const RISK_LEVELS = ['emergency', 'urgent', 'routine', 'non_health'] as const;
export const RiskLevelSchema = z.enum(RISK_LEVELS);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

const AnswerListItemSchema = z.string().trim().min(1).max(1_000);

export const AgentAnswerSchema = z
  .object({
    conclusion: z.string().trim().min(1).max(2_000),
    explanation: z.string().trim().min(1).max(8_000).optional(),
    actions: z.array(AnswerListItemSchema).max(10),
    observe: z.array(AnswerListItemSchema).max(10),
    escalation: z.string().trim().min(1).max(2_000).optional(),
  })
  .strict();

export type AgentAnswer = z.infer<typeof AgentAnswerSchema>;

const ClaimKeySchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/);

const uniqueStrings = (values: readonly string[]): boolean =>
  new Set(values).size === values.length;

export const CitationSchema = z
  .object({
    sourceId: OpaqueIdSchema,
    locator: z.string().trim().min(1).max(512).optional(),
    claimKeys: z
      .array(ClaimKeySchema)
      .min(1)
      .max(32)
      .refine(uniqueStrings, 'Citation claim keys must be unique'),
  })
  .strict();

export type Citation = z.infer<typeof CitationSchema>;

export const ClarificationSchema = z
  .object({
    question: z.string().trim().min(1).max(1_000),
    fields: z
      .array(ClaimKeySchema)
      .min(1)
      .max(12)
      .refine(uniqueStrings, 'Clarification fields must be unique'),
  })
  .strict();

export type Clarification = z.infer<typeof ClarificationSchema>;

export const RECORD_PROPOSAL_TYPES = [
  'daily_event',
  'child_fact',
  'private_memory',
  'reminder',
] as const;

export const RecordProposalSchema = z
  .object({
    recordType: z.enum(RECORD_PROPOSAL_TYPES),
    content: JsonObjectSchema,
    visibility: VisibilitySchema,
    confirmationPolicy: ConfirmationPolicySchema,
    citationSourceIds: z
      .array(OpaqueIdSchema)
      .max(20)
      .refine(uniqueStrings, 'Proposal citation source IDs must be unique'),
  })
  .strict();

export type RecordProposal = z.infer<typeof RecordProposalSchema>;

export const PlanProposalSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    summary: z.string().trim().min(1).max(2_000).optional(),
    steps: z.array(z.string().trim().min(1).max(1_000)).min(1).max(30),
    important: z.boolean(),
    visibility: VisibilitySchema,
    confirmationPolicy: ConfirmationPolicySchema,
    citationSourceIds: z
      .array(OpaqueIdSchema)
      .max(20)
      .refine(uniqueStrings, 'Proposal citation source IDs must be unique'),
  })
  .strict()
  .superRefine((proposal, context) => {
    if (proposal.important && proposal.confirmationPolicy !== 'family_steward_review') {
      context.addIssue({
        code: 'custom',
        path: ['confirmationPolicy'],
        message: 'Important plans require family_steward_review',
      });
    }
  });

export type PlanProposal = z.infer<typeof PlanProposalSchema>;

export const REVIEW_PROPOSAL_CATEGORIES = [
  'critical_health_fact',
  'knowledge_conflict',
  'core_parenting_principle',
  'important_care_plan',
  'administrator_repair',
  'other',
] as const;

export const ReviewProposalSchema = z
  .object({
    category: z.enum(REVIEW_PROPOSAL_CATEGORIES),
    priority: z.enum(['low', 'normal', 'high', 'critical']),
    proposedValue: JsonValueSchema,
    currentValue: JsonValueSchema.optional(),
    reason: z.string().trim().min(1).max(2_000),
    requiredRole: z.literal('family_steward'),
    citationSourceIds: z
      .array(OpaqueIdSchema)
      .max(20)
      .refine(uniqueStrings, 'Proposal citation source IDs must be unique'),
  })
  .strict();

export type ReviewProposal = z.infer<typeof ReviewProposalSchema>;

export const AgentDecisionSchema = z
  .object({
    schemaVersion: z.literal(AGENT_DECISION_SCHEMA_VERSION),
    intent: AgentIntentSchema,
    riskLevel: RiskLevelSchema,
    answer: AgentAnswerSchema,
    clarification: ClarificationSchema.optional(),
    citations: z.array(CitationSchema).max(30),
    proposedRecords: z.array(RecordProposalSchema).max(20),
    proposedPlan: PlanProposalSchema.optional(),
    proposedReviewItems: z.array(ReviewProposalSchema).max(20),
  })
  .strict()
  .superRefine((decision, context) => {
    const citedSourceIds = new Set(decision.citations.map((citation) => citation.sourceId));
    const referencedProposalIds = [
      ...decision.proposedRecords.flatMap((proposal) => proposal.citationSourceIds),
      ...(decision.proposedPlan?.citationSourceIds ?? []),
      ...decision.proposedReviewItems.flatMap((proposal) => proposal.citationSourceIds),
    ];

    for (const sourceId of referencedProposalIds) {
      if (!citedSourceIds.has(sourceId)) {
        context.addIssue({
          code: 'custom',
          path: ['citations'],
          message: `Proposal references uncited source ${sourceId}`,
        });
      }
    }
  });

export type AgentDecision = z.infer<typeof AgentDecisionSchema>;

/**
 * Provider-facing wire schema for the first durable, advisory-only generation
 * slice. Every property is required (nullable where appropriate) so it can be
 * used with strict JSON Schema providers without granting the model any
 * mutation, citation, plan, or review capability.
 */
export const AdvisoryGenerationOutputSchema = z
  .object({
    schemaVersion: z.literal(AGENT_DECISION_SCHEMA_VERSION),
    intent: z.literal('consultation'),
    riskLevel: z.literal('non_health'),
    answer: z
      .object({
        conclusion: z.string().trim().min(1).max(2_000),
        explanation: z.string().trim().min(1).max(8_000).nullable(),
        actions: z.array(AnswerListItemSchema).max(10),
        observe: z.array(AnswerListItemSchema).max(10),
        escalation: z.string().trim().min(1).max(2_000).nullable(),
      })
      .strict(),
  })
  .strict();

export type AdvisoryGenerationOutput = z.infer<typeof AdvisoryGenerationOutputSchema>;

/**
 * Fully explicit provider wire contract for interactive read-only answers.
 * Nullable answer details keep every JSON Schema property required, while the
 * absence of citation and mutation fields makes those capabilities impossible
 * for the provider to request through this contract.
 */
export const ReadOnlyGenerationOutputSchema = z
  .object({
    schemaVersion: z.literal(AGENT_DECISION_SCHEMA_VERSION),
    intent: AgentIntentSchema,
    riskLevel: RiskLevelSchema,
    answer: z
      .object({
        conclusion: z.string().trim().min(1).max(2_000),
        explanation: z.string().trim().min(1).max(8_000).nullable(),
        actions: z.array(AnswerListItemSchema).max(10),
        observe: z.array(AnswerListItemSchema).max(10),
        escalation: z.string().trim().min(1).max(2_000).nullable(),
      })
      .strict(),
  })
  .strict();

export type ReadOnlyGenerationOutput = z.infer<typeof ReadOnlyGenerationOutputSchema>;

/**
 * Durable generation work is referenced through PostgreSQL-owned identifiers.
 * Redis never carries the prompt, message body, member identity, or context.
 */
export const AgentGenerationRequestedEventSchema = z
  .object({
    id: OpaqueIdSchema,
    type: z.literal('agent.generation.requested.v1'),
    payload: z.object({ generationRunId: OpaqueIdSchema }).strict(),
  })
  .strict();

export type AgentGenerationRequestedEvent = z.infer<typeof AgentGenerationRequestedEventSchema>;

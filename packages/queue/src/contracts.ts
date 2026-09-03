import { z } from 'zod';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const EVENT_NAME_PATTERN = /^[a-z][a-z0-9_.-]{2,127}\.v[1-9][0-9]*$/u;
const MACHINE_NAME_PATTERN = /^[a-z][a-z0-9_.-]{0,63}$/u;

export const QueueClassSchema = z.enum([
  'conversation',
  'generation',
  'document',
  'delivery',
  'reminder',
  'cleanup',
]);

export type QueueClass = z.infer<typeof QueueClassSchema>;

export const OutboxQueuePayloadSchema = z.strictObject({
  householdId: z.string().regex(UUID_V7_PATTERN),
  outboxEventId: z.string().regex(UUID_V7_PATTERN),
});

export type OutboxQueuePayload = z.infer<typeof OutboxQueuePayloadSchema>;

export const OutboxReferenceJobSchema = z
  .strictObject({
    id: z.string().regex(UUID_V7_PATTERN),
    type: z.string().regex(EVENT_NAME_PATTERN),
    payload: OutboxQueuePayloadSchema,
  })
  .superRefine((job, context) => {
    if (job.id !== job.payload.outboxEventId) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'job id must equal the outbox event id',
      });
    }
  });

export type OutboxReferenceJob = z.infer<typeof OutboxReferenceJobSchema>;

export const QueuePolicySchema = z
  .strictObject({
    concurrency: z.number().int().min(1).max(128),
    attempts: z.number().int().min(1).max(25),
    timeoutMs: z.number().int().min(100).max(900_000),
    backoffDelayMs: z.number().int().min(100).max(3_600_000),
    lockDurationMs: z.number().int().min(1_000).max(3_600_000),
    maxStalledCount: z.number().int().min(0).max(5),
    completedRetentionSeconds: z.number().int().min(60).max(2_592_000),
    completedRetentionCount: z.number().int().min(1).max(100_000),
    failedRetentionSeconds: z.number().int().min(3_600).max(7_776_000),
    failedRetentionCount: z.number().int().min(1).max(100_000),
  })
  .superRefine((policy, context) => {
    if (policy.lockDurationMs < policy.timeoutMs) {
      context.addIssue({
        code: 'custom',
        path: ['lockDurationMs'],
        message: 'lock duration must cover the handler timeout',
      });
    }
  });

export type QueuePolicy = z.infer<typeof QueuePolicySchema>;

export const DEFAULT_QUEUE_POLICIES: Readonly<Record<QueueClass, QueuePolicy>> = Object.freeze({
  conversation: Object.freeze({
    concurrency: 8,
    attempts: 5,
    timeoutMs: 45_000,
    backoffDelayMs: 1_000,
    lockDurationMs: 60_000,
    maxStalledCount: 1,
    completedRetentionSeconds: 604_800,
    completedRetentionCount: 10_000,
    failedRetentionSeconds: 2_592_000,
    failedRetentionCount: 10_000,
  }),
  generation: Object.freeze({
    concurrency: 2,
    // PostgreSQL generation_runs, not BullMQ attempts, own provider-call
    // retry and cost budgets. These attempts cover only transient database or
    // queue orchestration failures before a durable outcome is recorded. The
    // backoff exceeds the default 90s PostgreSQL call lease so a stalled job
    // does not repeatedly burn physical attempts before recovery can classify
    // the call outcome as uncertain.
    attempts: 3,
    timeoutMs: 60_000,
    backoffDelayMs: 105_000,
    lockDurationMs: 75_000,
    maxStalledCount: 1,
    completedRetentionSeconds: 604_800,
    completedRetentionCount: 10_000,
    failedRetentionSeconds: 2_592_000,
    failedRetentionCount: 10_000,
  }),
  document: Object.freeze({
    concurrency: 2,
    attempts: 4,
    timeoutMs: 300_000,
    backoffDelayMs: 5_000,
    lockDurationMs: 360_000,
    maxStalledCount: 1,
    completedRetentionSeconds: 604_800,
    completedRetentionCount: 5_000,
    failedRetentionSeconds: 2_592_000,
    failedRetentionCount: 10_000,
  }),
  delivery: Object.freeze({
    concurrency: 8,
    attempts: 5,
    timeoutMs: 30_000,
    // PostgreSQL delivery ownership is leased for 60 seconds. Keep the first
    // retry beyond that lease with recovery margin so ordinary BullMQ backoff
    // cannot burn the full physical attempt budget against one active lease.
    // Durable recovery remains required; this is not non-attempt deferral.
    backoffDelayMs: 75_000,
    lockDurationMs: 45_000,
    maxStalledCount: 1,
    completedRetentionSeconds: 604_800,
    completedRetentionCount: 20_000,
    failedRetentionSeconds: 2_592_000,
    failedRetentionCount: 20_000,
  }),
  reminder: Object.freeze({
    concurrency: 4,
    attempts: 5,
    timeoutMs: 30_000,
    backoffDelayMs: 2_000,
    lockDurationMs: 45_000,
    maxStalledCount: 1,
    completedRetentionSeconds: 604_800,
    completedRetentionCount: 20_000,
    failedRetentionSeconds: 2_592_000,
    failedRetentionCount: 20_000,
  }),
  cleanup: Object.freeze({
    concurrency: 1,
    attempts: 3,
    timeoutMs: 600_000,
    backoffDelayMs: 10_000,
    lockDurationMs: 660_000,
    maxStalledCount: 1,
    completedRetentionSeconds: 86_400,
    completedRetentionCount: 1_000,
    failedRetentionSeconds: 2_592_000,
    failedRetentionCount: 5_000,
  }),
});

export const QueueRegistryConfigSchema = z.strictObject({
  namespace: z.string().regex(MACHINE_NAME_PATTERN).max(48),
  keyPrefix: z.string().regex(MACHINE_NAME_PATTERN).max(48).default('parenting'),
  readinessTimeoutMs: z.number().int().min(100).max(30_000).default(5_000),
  policies: z.partialRecord(QueueClassSchema, QueuePolicySchema).default({}),
});

export type QueueRegistryConfigInput = z.input<typeof QueueRegistryConfigSchema>;

export interface ParsedQueueRegistryConfig {
  readonly namespace: string;
  readonly keyPrefix: string;
  readonly readinessTimeoutMs: number;
  readonly policies: Readonly<Record<QueueClass, QueuePolicy>>;
}

export function parseQueueRegistryConfig(
  input: QueueRegistryConfigInput,
): ParsedQueueRegistryConfig {
  const parsed = QueueRegistryConfigSchema.parse(input);
  const policies = Object.fromEntries(
    QueueClassSchema.options.map((queueClass) => [
      queueClass,
      Object.freeze(parsed.policies[queueClass] ?? DEFAULT_QUEUE_POLICIES[queueClass]),
    ]),
  ) as Record<QueueClass, QueuePolicy>;

  return Object.freeze({
    namespace: parsed.namespace,
    keyPrefix: parsed.keyPrefix,
    readinessTimeoutMs: parsed.readinessTimeoutMs,
    policies: Object.freeze(policies),
  });
}

export const QueueHandlerOutcomeSchema = z.enum(['processed', 'duplicate']);
export type QueueHandlerOutcome = z.infer<typeof QueueHandlerOutcomeSchema>;

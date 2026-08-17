import { z } from 'zod';

export const QueueFailureCodeSchema = z.enum([
  'QUEUE_DEPENDENCY_UNAVAILABLE',
  'QUEUE_EVENT_NOT_FOUND',
  'QUEUE_EVENT_NOT_AUTHORIZED',
  'QUEUE_FAILURE_RECORD_FAILED',
  'QUEUE_HANDLER_EXCEPTION',
  'QUEUE_HANDLER_PERMANENT_FAILURE',
  'QUEUE_HANDLER_RETRYABLE_FAILURE',
  'QUEUE_HANDLER_RESULT_INVALID',
  'QUEUE_HANDLER_TIMEOUT',
  'QUEUE_JOB_SCHEMA_INVALID',
  'QUEUE_WORKER_ABORTED',
  'QUEUE_WORKER_STALLED',
]);

export type QueueFailureCode = z.infer<typeof QueueFailureCodeSchema>;

const FAILURE_SUMMARIES: Readonly<Record<QueueFailureCode, string>> = Object.freeze({
  QUEUE_DEPENDENCY_UNAVAILABLE: 'A required queue handler dependency is unavailable',
  QUEUE_EVENT_NOT_FOUND: 'The referenced outbox event was not found',
  QUEUE_EVENT_NOT_AUTHORIZED: 'The referenced outbox event is outside the authorized scope',
  QUEUE_FAILURE_RECORD_FAILED: 'The durable queue failure state could not be recorded',
  QUEUE_HANDLER_EXCEPTION: 'The queue handler returned an unclassified exception',
  QUEUE_HANDLER_PERMANENT_FAILURE: 'The queue handler rejected the event permanently',
  QUEUE_HANDLER_RETRYABLE_FAILURE: 'The queue handler requested a bounded retry',
  QUEUE_HANDLER_RESULT_INVALID: 'The queue handler returned an invalid outcome',
  QUEUE_HANDLER_TIMEOUT: 'The queue handler exceeded its configured timeout',
  QUEUE_JOB_SCHEMA_INVALID: 'The queue job failed the ID-only contract',
  QUEUE_WORKER_ABORTED: 'The queue worker aborted the active attempt',
  QUEUE_WORKER_STALLED: 'The queue worker exhausted execution outside the handler boundary',
});

export abstract class QueueHandlerError extends Error {
  abstract readonly retryable: boolean;
  readonly code: QueueFailureCode;

  protected constructor(code: QueueFailureCode) {
    const parsedCode = QueueFailureCodeSchema.parse(code);
    super(FAILURE_SUMMARIES[parsedCode]);
    this.code = parsedCode;
  }
}

export class RetryableQueueHandlerError extends QueueHandlerError {
  override readonly name = 'RetryableQueueHandlerError';
  readonly retryable = true;

  constructor(
    code:
      | 'QUEUE_DEPENDENCY_UNAVAILABLE'
      | 'QUEUE_FAILURE_RECORD_FAILED'
      | 'QUEUE_HANDLER_EXCEPTION'
      | 'QUEUE_HANDLER_RETRYABLE_FAILURE'
      | 'QUEUE_HANDLER_TIMEOUT'
      | 'QUEUE_WORKER_ABORTED' = 'QUEUE_HANDLER_RETRYABLE_FAILURE',
  ) {
    super(code);
  }
}

export class PermanentQueueHandlerError extends QueueHandlerError {
  override readonly name = 'PermanentQueueHandlerError';
  readonly retryable = false;

  constructor(
    code:
      | 'QUEUE_EVENT_NOT_FOUND'
      | 'QUEUE_EVENT_NOT_AUTHORIZED'
      | 'QUEUE_HANDLER_PERMANENT_FAILURE'
      | 'QUEUE_HANDLER_RESULT_INVALID'
      | 'QUEUE_JOB_SCHEMA_INVALID' = 'QUEUE_HANDLER_PERMANENT_FAILURE',
  ) {
    super(code);
  }
}

export class QueueAdapterConfigurationError extends Error {
  readonly code = 'QUEUE_ADAPTER_CONFIGURATION_INVALID';

  constructor() {
    super('Queue adapter configuration is invalid');
    this.name = 'QueueAdapterConfigurationError';
  }
}

export class QueueAdapterLifecycleError extends Error {
  readonly code: 'QUEUE_NOT_READY' | 'QUEUE_CLOSE_FAILED';

  constructor(code: 'QUEUE_NOT_READY' | 'QUEUE_CLOSE_FAILED') {
    super(code === 'QUEUE_NOT_READY' ? 'Queue dependency is not ready' : 'Queue close failed');
    this.name = 'QueueAdapterLifecycleError';
    this.code = code;
  }
}

export class QueueJobContractError extends Error {
  readonly code = 'QUEUE_JOB_CONTRACT_INVALID';

  constructor() {
    super('Queue job failed the ID-only publication contract');
    this.name = 'QueueJobContractError';
  }
}

export class QueuePublishError extends Error {
  readonly code = 'QUEUE_PUBLISH_FAILED';

  constructor() {
    super('Queue publication failed');
    this.name = 'QueuePublishError';
  }
}

export class QueueJobIdConflictError extends Error {
  readonly code = 'QUEUE_JOB_ID_CONFLICT';

  constructor() {
    super('Queue job ID is already bound to a different canonical reference');
    this.name = 'QueueJobIdConflictError';
  }
}

export class QueueRepairError extends Error {
  readonly code: 'QUEUE_REPAIR_FAILED' | 'QUEUE_REPAIR_LEASE_EXPIRED';

  constructor(code: 'QUEUE_REPAIR_FAILED' | 'QUEUE_REPAIR_LEASE_EXPIRED' = 'QUEUE_REPAIR_FAILED') {
    super(
      code === 'QUEUE_REPAIR_LEASE_EXPIRED'
        ? 'Queue repair lease expired'
        : 'Queue repair operation failed',
    );
    this.name = 'QueueRepairError';
    this.code = code;
  }
}

export function safeFailureCode(error: unknown): QueueFailureCode {
  if (error instanceof QueueHandlerError) return error.code;
  return 'QUEUE_HANDLER_EXCEPTION';
}

export function safeFailureMessage(code: QueueFailureCode): string {
  return `${code}: ${FAILURE_SUMMARIES[code]}`;
}

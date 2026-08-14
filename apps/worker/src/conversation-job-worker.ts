import type {
  ChannelAdapter,
  ChannelRuntimeEnvironment,
  DeliveryRunResult,
  MinimalInboundOutboxJob,
  MinimalOutboundQueueJob,
  OutboundLedgerRecord,
} from '@parenting-assistant/channels';

export type { MinimalInboundOutboxJob } from '@parenting-assistant/channels';
export type WorkerChannelAdapter = ChannelAdapter;
export type WorkerChannelEnvironment = ChannelRuntimeEnvironment;

export interface ConversationRuntimePort {
  readonly inboundStore: Readonly<{
    getOutboxJob(jobId: string): MinimalInboundOutboxJob | undefined;
  }>;
  readonly outboundLedger: Readonly<{
    getRecord(outboundMessageId: string): OutboundLedgerRecord | undefined;
  }>;
  processInboundJob(
    job: MinimalInboundOutboxJob,
  ): Promise<Readonly<{ duplicate: boolean; outboundJob: MinimalOutboundQueueJob }>>;
  deliver(
    adapter: WorkerChannelAdapter,
    job: MinimalOutboundQueueJob,
    environment: WorkerChannelEnvironment,
  ): Promise<DeliveryRunResult>;
}

type ProcessingFailureCode =
  | 'INVALID_INBOUND_JOB_SHAPE'
  | 'UNKNOWN_INBOUND_JOB'
  | 'INBOUND_JOB_PAYLOAD_MISMATCH'
  | 'INBOUND_PROCESSING_FAILED'
  | 'OUTBOUND_RECORD_MISSING';

type DeliveryFailureCode = 'CHANNEL_ADAPTER_UNAVAILABLE' | 'DELIVERY_EXECUTION_FAILED';

type JobResultBase = Readonly<{
  jobId: string;
  inboundEventId: string;
}>;

export type ConversationJobRunResult =
  | (JobResultBase &
      Readonly<{
        outcome: 'processing_failed';
        errorCode: ProcessingFailureCode;
        retryable: boolean;
      }>)
  | (JobResultBase &
      Readonly<{
        outcome: 'delivery_configuration_failed';
        outboundMessageId: string;
        errorCode: DeliveryFailureCode;
        retryable: false;
      }>)
  | (JobResultBase &
      Readonly<{
        outcome: 'sent';
        outboundMessageId: string;
        processingDuplicate: boolean;
        sendAttempted: true;
        attemptCount: number;
      }>)
  | (JobResultBase &
      Readonly<{
        outcome: 'already_delivered';
        outboundMessageId: string;
        processingDuplicate: boolean;
        sendAttempted: false;
        attemptCount: number;
      }>)
  | (JobResultBase &
      Readonly<{
        outcome: 'send_retry_scheduled';
        outboundMessageId: string;
        processingDuplicate: boolean;
        sendAttempted: true;
        attemptCount: number;
        nextAttemptAt: string;
        errorCode: string;
        retryable: true;
      }>)
  | (JobResultBase &
      Readonly<{
        outcome: 'send_retry_pending' | 'delivery_in_progress';
        outboundMessageId: string;
        processingDuplicate: boolean;
        sendAttempted: false;
        attemptCount: number;
        retryable: true;
        nextAttemptAt?: string;
        errorCode?: string;
      }>)
  | (JobResultBase &
      Readonly<{
        outcome: 'send_permanent_failure';
        outboundMessageId: string;
        processingDuplicate: boolean;
        sendAttempted: boolean;
        attemptCount: number;
        errorCode: string;
        retryable: false;
      }>);

export type ChannelAdapterResolver = (adapterId: string) => WorkerChannelAdapter | undefined;

export type ConversationJobWorkerOptions = Readonly<{
  runtime: ConversationRuntimePort;
  resolveAdapter: ChannelAdapterResolver;
  environment: WorkerChannelEnvironment;
}>;

/**
 * Offline application composition for the trusted-text conversation path.
 *
 * The queue contract contains IDs only. Sensitive content is loaded by the
 * runtime from its authorized repositories, and no response text is returned
 * in this job result. In-flight jobs with the same canonical outbox ID are
 * serialized so concurrent redelivery cannot race the model or channel send.
 *
 * @deprecated Offline/test-only reference. This class calls channel delivery
 * directly and must never be composed by the production worker. Production
 * code must use the package's default transactional consumer entry point.
 */
export class ConversationJobWorker {
  readonly #runtime: ConversationRuntimePort;
  readonly #resolveAdapter: ChannelAdapterResolver;
  readonly #environment: WorkerChannelEnvironment;
  readonly #inFlight = new Map<string, Promise<ConversationJobRunResult>>();

  constructor(options: ConversationJobWorkerOptions) {
    this.#runtime = options.runtime;
    this.#resolveAdapter = options.resolveAdapter;
    if (options.environment === undefined) {
      throw new TypeError('Worker channel environment must be explicit');
    }
    this.#environment = options.environment;
  }

  async handle(candidate: unknown): Promise<ConversationJobRunResult> {
    const job = parseMinimalInboundJob(candidate);
    if (job === undefined) {
      return {
        jobId: 'invalid',
        inboundEventId: 'invalid',
        outcome: 'processing_failed',
        errorCode: 'INVALID_INBOUND_JOB_SHAPE',
        retryable: false,
      };
    }

    const inFlight = this.#inFlight.get(job.id);
    if (inFlight !== undefined) {
      await inFlight;
      return this.#run(job);
    }

    const execution = this.#run(job);
    this.#inFlight.set(job.id, execution);
    try {
      return await execution;
    } finally {
      if (this.#inFlight.get(job.id) === execution) {
        this.#inFlight.delete(job.id);
      }
    }
  }

  async #run(job: MinimalInboundOutboxJob): Promise<ConversationJobRunResult> {
    const base = { jobId: job.id, inboundEventId: job.payload.inboundEventId } as const;
    const validationFailure = this.#validateCanonicalJob(job);
    if (validationFailure !== undefined) {
      return {
        ...base,
        outcome: 'processing_failed',
        errorCode: validationFailure,
        retryable: validationFailure === 'UNKNOWN_INBOUND_JOB',
      };
    }

    let processed: Awaited<ReturnType<ConversationRuntimePort['processInboundJob']>>;
    try {
      processed = await this.#runtime.processInboundJob(job);
    } catch {
      return {
        ...base,
        outcome: 'processing_failed',
        errorCode: 'INBOUND_PROCESSING_FAILED',
        retryable: true,
      };
    }

    const outboundMessageId = processed.outboundJob.payload.outboundMessageId;
    const outboundBefore = this.#runtime.outboundLedger.getRecord(outboundMessageId);
    if (outboundBefore === undefined) {
      return {
        ...base,
        outcome: 'processing_failed',
        errorCode: 'OUTBOUND_RECORD_MISSING',
        retryable: true,
      };
    }

    const adapter = this.#resolveAdapter(outboundBefore.adapterId);
    if (adapter === undefined) {
      return {
        ...base,
        outcome: 'delivery_configuration_failed',
        outboundMessageId,
        errorCode: 'CHANNEL_ADAPTER_UNAVAILABLE',
        retryable: false,
      };
    }

    let delivery: Awaited<ReturnType<ConversationRuntimePort['deliver']>>;
    try {
      delivery = await this.#runtime.deliver(adapter, processed.outboundJob, this.#environment);
    } catch {
      return {
        ...base,
        outcome: 'delivery_configuration_failed',
        outboundMessageId,
        errorCode: 'DELIVERY_EXECUTION_FAILED',
        retryable: false,
      };
    }

    if (delivery.outcome === 'sent') {
      return {
        ...base,
        outcome: 'sent',
        outboundMessageId,
        processingDuplicate: processed.duplicate,
        sendAttempted: true,
        attemptCount: delivery.record.attemptCount,
      };
    }

    if (delivery.outcome === 'retry_scheduled') {
      return {
        ...base,
        outcome: 'send_retry_scheduled',
        outboundMessageId,
        processingDuplicate: processed.duplicate,
        sendAttempted: true,
        attemptCount: delivery.record.attemptCount,
        nextAttemptAt: requiredString(delivery.record.nextAttemptAt, 'nextAttemptAt'),
        errorCode: requiredString(delivery.record.lastErrorCode, 'lastErrorCode'),
        retryable: true,
      };
    }

    if (delivery.outcome === 'permanent_failure') {
      return {
        ...base,
        outcome: 'send_permanent_failure',
        outboundMessageId,
        processingDuplicate: processed.duplicate,
        sendAttempted: true,
        attemptCount: delivery.record.attemptCount,
        errorCode: requiredString(delivery.record.lastErrorCode, 'lastErrorCode'),
        retryable: false,
      };
    }

    const current = delivery.record;
    if (current?.status === 'sent') {
      return {
        ...base,
        outcome: 'already_delivered',
        outboundMessageId,
        processingDuplicate: processed.duplicate,
        sendAttempted: false,
        attemptCount: current.attemptCount,
      };
    }
    if (current?.status === 'permanent_failure') {
      return {
        ...base,
        outcome: 'send_permanent_failure',
        outboundMessageId,
        processingDuplicate: processed.duplicate,
        sendAttempted: false,
        attemptCount: current.attemptCount,
        errorCode: requiredString(current.lastErrorCode, 'lastErrorCode'),
        retryable: false,
      };
    }
    if (current?.status === 'retry_scheduled') {
      return {
        ...base,
        outcome: 'send_retry_pending',
        outboundMessageId,
        processingDuplicate: processed.duplicate,
        sendAttempted: false,
        attemptCount: current.attemptCount,
        retryable: true,
        nextAttemptAt: requiredString(current.nextAttemptAt, 'nextAttemptAt'),
        errorCode: requiredString(current.lastErrorCode, 'lastErrorCode'),
      };
    }

    return {
      ...base,
      outcome: 'delivery_in_progress',
      outboundMessageId,
      processingDuplicate: processed.duplicate,
      sendAttempted: false,
      attemptCount: current?.attemptCount ?? outboundBefore.attemptCount,
      retryable: true,
    };
  }

  #validateCanonicalJob(job: MinimalInboundOutboxJob): ProcessingFailureCode | undefined {
    const canonical = this.#runtime.inboundStore.getOutboxJob(job.id);
    if (canonical === undefined) return 'UNKNOWN_INBOUND_JOB';
    if (
      canonical.type !== job.type ||
      canonical.payload.inboundEventId !== job.payload.inboundEventId ||
      canonical.payload.messageId !== job.payload.messageId
    ) {
      return 'INBOUND_JOB_PAYLOAD_MISMATCH';
    }
    return undefined;
  }
}

function parseMinimalInboundJob(value: unknown): MinimalInboundOutboxJob | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['id', 'payload', 'type'])) return undefined;
  const payload = value['payload'];
  if (!isRecord(payload) || !hasExactKeys(payload, ['inboundEventId', 'messageId'])) {
    return undefined;
  }

  const id = nonEmptyString(value['id']);
  const inboundEventId = nonEmptyString(payload['inboundEventId']);
  const messageId = nonEmptyString(payload['messageId']);
  if (
    id === undefined ||
    value['type'] !== 'channel.message.received.v1' ||
    inboundEventId === undefined ||
    messageId === undefined
  ) {
    return undefined;
  }

  return {
    id,
    type: 'channel.message.received.v1',
    payload: { inboundEventId, messageId },
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function requiredString(value: string | undefined, name: string): string {
  if (value === undefined || value.length === 0) {
    throw new Error(`Outbound ledger invariant missing ${name}`);
  }
  return value;
}

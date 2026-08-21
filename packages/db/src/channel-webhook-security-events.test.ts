import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  ChannelWebhookSecurityEventPersistenceError,
  ChannelWebhookSecurityEventValidationError,
  PgChannelWebhookSecurityEventRecorder,
  type ChannelWebhookSecurityEventInput,
  type Queryable,
  type TransactionPort,
} from './index.js';

const GENERATED_ID = '0198c495-9400-7000-8000-000000000001';
const BUCKET = new Date('2026-08-20T03:56:00.000Z');
const INPUT: ChannelWebhookSecurityEventInput = Object.freeze({
  channel: 'mock_wechat',
  adapterId: 'mock_wechat',
  reasonCode: 'INVALID_SIGNATURE',
});

describe('PostgreSQL channel webhook security event recorder', () => {
  it('uses one short transaction and one atomic, server-timed minute upsert', async () => {
    const db = new RecordingQueryable(validRow());
    const transactions = new RecordingTransactionPort(db);
    const controller = new AbortController();
    const recorder = new PgChannelWebhookSecurityEventRecorder({
      transactionPort: transactions,
      idGenerator: () => GENERATED_ID,
    });

    await expect(recorder.recordRejected(INPUT, controller.signal)).resolves.toBeUndefined();

    expect(transactions.calls).toBe(1);
    expect(transactions.signals).toEqual([controller.signal]);
    expect(db.calls).toHaveLength(1);
    const call = db.calls[0];
    expect(call?.text).toContain('SELECT statement_timestamp() AS observed_at');
    expect(call?.text).toContain(
      'ON CONFLICT (channel, adapter_id, reason_code, bucket_started_at) DO UPDATE',
    );
    expect(call?.text).toContain(
      'occurrence_count = channel_webhook_security_events.occurrence_count + 1',
    );
    expect(call?.text).toContain(
      'first_seen_at = LEAST(\n                channel_webhook_security_events.first_seen_at',
    );
    expect(call?.text).toContain(
      'last_seen_at = GREATEST(\n                channel_webhook_security_events.last_seen_at',
    );
    expect(call?.values).toEqual([GENERATED_ID, 'mock_wechat', 'mock_wechat', 'INVALID_SIGNATURE']);
    expect(call?.values).toHaveLength(4);
  });

  it.each(['INVALID_SIGNATURE', 'REPLAY_WINDOW_EXCEEDED', 'INBOUND_EVENT_CONFLICT'] as const)(
    'accepts the fixed %s reason',
    async (reasonCode) => {
      const db = new RecordingQueryable(validRow({ reason_code: reasonCode }));
      const recorder = createRecorder(db);
      await expect(recorder.recordRejected({ ...INPUT, reasonCode })).resolves.toBeUndefined();
      expect(db.calls[0]?.values[3]).toBe(reasonCode);
    },
  );

  it('rejects every non-DTO field before generating an ID or opening a transaction', async () => {
    let generated = false;
    const db = new RecordingQueryable(validRow());
    const transactions = new RecordingTransactionPort(db);
    const recorder = new PgChannelWebhookSecurityEventRecorder({
      transactionPort: transactions,
      idGenerator: () => {
        generated = true;
        return GENERATED_ID;
      },
    });
    const contaminated = {
      ...INPUT,
      rawBody: 'must-never-cross-the-port',
    } as ChannelWebhookSecurityEventInput;

    await expect(recorder.recordRejected(contaminated)).rejects.toEqual(
      new ChannelWebhookSecurityEventValidationError(),
    );
    expect(generated).toBe(false);
    expect(transactions.calls).toBe(0);
    expect(db.calls).toEqual([]);
  });

  it.each([
    { ...INPUT, channel: 'Mock_Wechat' },
    { ...INPUT, adapterId: 'mock.wechat' },
    { ...INPUT, reasonCode: 'BAD_SIGNATURE' as 'INVALID_SIGNATURE' },
    Object.create(INPUT) as ChannelWebhookSecurityEventInput,
  ])('fails closed on invalid trusted coordinates or reason vocabulary', async (input) => {
    const db = new RecordingQueryable(validRow());
    const transactions = new RecordingTransactionPort(db);
    const recorder = new PgChannelWebhookSecurityEventRecorder({
      transactionPort: transactions,
      idGenerator: () => GENERATED_ID,
    });
    await expect(recorder.recordRejected(input)).rejects.toBeInstanceOf(
      ChannelWebhookSecurityEventValidationError,
    );
    expect(transactions.calls).toBe(0);
  });

  it('passes through an already-aborted signal without adding callback-derived parameters', async () => {
    const db = new RecordingQueryable(validRow());
    const transactions = new RecordingTransactionPort(db);
    const recorder = createRecorder(db, transactions);
    const controller = new AbortController();
    const reason = new Error('bounded security recorder deadline');
    controller.abort(reason);

    await expect(recorder.recordRejected(INPUT, controller.signal)).rejects.toEqual(
      new ChannelWebhookSecurityEventPersistenceError(),
    );
    expect(transactions.signals).toEqual([controller.signal]);
    expect(db.calls).toEqual([]);
  });

  it('replaces generator, database, and malformed-row details with one fixed safe error', async () => {
    const secret = 'sensitive callback bytes';
    const invalidIdRecorder = new PgChannelWebhookSecurityEventRecorder({
      transactionPort: new RecordingTransactionPort(new RecordingQueryable(validRow())),
      idGenerator: () => secret,
    });
    await expect(invalidIdRecorder.recordRejected(INPUT)).rejects.toEqual(
      new ChannelWebhookSecurityEventPersistenceError(),
    );

    const failingDb = new RecordingQueryable(validRow(), new Error(secret));
    await expect(createRecorder(failingDb).recordRejected(INPUT)).rejects.toEqual(
      new ChannelWebhookSecurityEventPersistenceError(),
    );

    const malformedDb = new RecordingQueryable(
      validRow({ bucket_started_at: new Date('2026-08-20T03:56:00.001Z') }),
    );
    await expect(createRecorder(malformedDb).recordRejected(INPUT)).rejects.toEqual(
      new ChannelWebhookSecurityEventPersistenceError(),
    );
  });

  it.each([
    { id: '00000000-0000-4000-8000-000000000001' },
    { channel: 'other' },
    { adapter_id: 'other' },
    { reason_code: 'UNKNOWN' },
    { occurrence_count: '0' },
    { occurrence_count: '9223372036854775808' },
    { first_seen_at: new Date('2026-08-20T03:55:59.999Z') },
    { last_seen_at: new Date('2026-08-20T03:57:00.000Z') },
  ])('fails closed when PostgreSQL returns malformed aggregate state', async (override) => {
    const db = new RecordingQueryable(validRow(override));
    await expect(createRecorder(db).recordRejected(INPUT)).rejects.toBeInstanceOf(
      ChannelWebhookSecurityEventPersistenceError,
    );
  });
});

function createRecorder(
  db: RecordingQueryable,
  transactions = new RecordingTransactionPort(db),
): PgChannelWebhookSecurityEventRecorder {
  return new PgChannelWebhookSecurityEventRecorder({
    transactionPort: transactions,
    idGenerator: () => GENERATED_ID,
  });
}

function validRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: GENERATED_ID,
    channel: 'mock_wechat',
    adapter_id: 'mock_wechat',
    reason_code: 'INVALID_SIGNATURE',
    bucket_started_at: new Date(BUCKET),
    occurrence_count: '1',
    first_seen_at: new Date(BUCKET.valueOf() + 1_000),
    last_seen_at: new Date(BUCKET.valueOf() + 2_000),
    ...overrides,
  };
}

class RecordingTransactionPort implements TransactionPort {
  calls = 0;
  readonly signals: (AbortSignal | undefined)[] = [];

  constructor(private readonly db: Queryable) {}

  async withTransaction<T>(
    operation: (client: Queryable) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    this.calls += 1;
    this.signals.push(signal);
    if (signal?.aborted === true) throw signal.reason;
    return operation(this.db);
  }
}

class RecordingQueryable implements Queryable {
  readonly calls: { readonly text: string; readonly values: readonly unknown[] }[] = [];

  constructor(
    private readonly row: Record<string, unknown>,
    private readonly failure?: Error,
  ) {}

  async query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.calls.push({ text, values: [...values] });
    if (this.failure !== undefined) throw this.failure;
    return queryResult<Row>([this.row], 1);
  }
}

function queryResult<Row extends QueryResultRow>(
  rows: readonly Record<string, unknown>[],
  rowCount: number,
): QueryResult<Row> {
  return {
    command: '',
    rowCount,
    oid: 0,
    fields: [],
    rows: rows.map((row) => ({ ...row }) as Row),
  };
}

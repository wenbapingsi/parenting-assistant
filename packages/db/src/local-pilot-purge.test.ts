import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  applyLocalPilotPurgeWatermark,
  LocalPilotPurgeAttestationError,
  LocalPilotPurgeCommitOutcomeUnknownError,
  LocalPilotPurgePersistenceError,
  LocalPilotPurgeValidationError,
  type LocalPilotPurgeWatermark,
} from './local-pilot-purge.js';
import type { MigrationClient, MigrationConnectionProvider } from './sql-migrations.js';

const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_schema_test',
});
const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000041';
const HUSBAND_ID = '00000000-0000-7000-8000-000000000042';
const DELETION_REQUEST_ID = '00000000-0000-7000-8000-000000000701';
const PURGE_REQUEST_ID = '00000000-0000-7000-8000-000000000702';
const STOPPED_AT = '2026-08-31T09:10:11.123Z';
const PURGED_AT = '2026-08-31T09:10:12.456Z';

describe('applyLocalPilotPurgeWatermark', () => {
  it('calls only the attested narrow routine and returns the frozen exact ten-field receipt', async () => {
    const harness = purgeHarness();
    const receipt = await applyLocalPilotPurgeWatermark(harness.provider, COORDINATES, watermark());

    expect(receipt).toEqual({
      purgeRequestId: PURGE_REQUEST_ID,
      householdId: HOUSEHOLD_ID,
      deletionRequestId: DELETION_REQUEST_ID,
      requestedByMemberId: HUSBAND_ID,
      stopUseEpoch: 1,
      purgeEpoch: 1,
      watermarkSequence: 2,
      status: 'active_payload_purged',
      stoppedAt: STOPPED_AT,
      purgedAt: PURGED_AT,
    });
    expect(Object.isFrozen(receipt)).toBe(true);
    expect(harness.provider.connectCount).toBe(1);
    expect(harness.client.commands.map(({ text }) => text)).toEqual([
      'BEGIN ISOLATION LEVEL SERIALIZABLE',
      expect.stringContaining('AS contract_ok'),
      expect.stringContaining('AS identity_ok'),
      expect.stringContaining('FROM "pilot_schema_test".pa_local_pilot_apply_purge_watermark('),
      'COMMIT',
    ]);
    const catalogValues = harness.client.commands[1]?.values ?? [];
    for (const expected of [
      COORDINATES.runtimeRole,
      COORDINATES.schemaName,
      COORDINATES.issuerRole,
      COORDINATES.maintenanceRole,
    ]) {
      expect(catalogValues).toContain(expected);
    }
    expect(harness.client.commands[1]?.text).toContain('pg_catalog.pg_auth_members');
    expect(harness.client.commands[1]?.text).toContain('pg_catalog.pg_policy');
    expect(harness.client.commands[1]?.text).toContain('pg_catalog.pg_trigger');
    expect(harness.client.commands[1]?.text).toContain('pg_catalog.sha256');
    expect(harness.client.commands[2]).toMatchObject({
      values: [COORDINATES.maintenanceRole, COORDINATES.schemaName],
    });
    expect(harness.client.commands[2]?.text).toContain('pg_catalog.has_sequence_privilege');
    expect(harness.client.commands[2]?.text).toContain('other_routine.oid <> routine.oid');
    expect(harness.client.commands[3]).toMatchObject({
      values: [
        PURGE_REQUEST_ID,
        HOUSEHOLD_ID,
        DELETION_REQUEST_ID,
        HUSBAND_ID,
        1,
        1,
        2,
        STOPPED_AT,
        PURGED_AT,
      ],
    });
    expect(harness.client.commands[3]?.text).not.toMatch(
      /\b(?:DELETE|UPDATE|INSERT|reason|body|ciphertext|fingerprint|credential)\b/iu,
    );
    expect(harness.client.releases).toHaveLength(1);
    expect(harness.client.releases[0]).toBeInstanceOf(Error);
  });

  it('accepts exact same receipt projection without adding a replay audit field', async () => {
    const harness = purgeHarness({ purged_at: new Date(PURGED_AT) });
    await expect(
      applyLocalPilotPurgeWatermark(harness.provider, COORDINATES, watermark()),
    ).resolves.toEqual({
      purgeRequestId: PURGE_REQUEST_ID,
      householdId: HOUSEHOLD_ID,
      deletionRequestId: DELETION_REQUEST_ID,
      requestedByMemberId: HUSBAND_ID,
      stopUseEpoch: 1,
      purgeEpoch: 1,
      watermarkSequence: 2,
      status: 'active_payload_purged',
      stoppedAt: STOPPED_AT,
      purgedAt: PURGED_AT,
    });
  });

  it('rejects malformed, non-fixed, non-canonical, aliased, and extra input before connecting', async () => {
    const invalid: unknown[] = [
      { ...watermark(), purgeRequestId: 'not-a-uuid' },
      { ...watermark(), householdId: '00000000-0000-7000-8000-000000000099' },
      { ...watermark(), requestedByMemberId: '00000000-0000-7000-8000-000000000043' },
      { ...watermark(), deletionRequestId: PURGE_REQUEST_ID },
      { ...watermark(), stopUseEpoch: 2 },
      { ...watermark(), purgeEpoch: 0 },
      { ...watermark(), purgeEpoch: 2 },
      { ...watermark(), watermarkSequence: 1 },
      { ...watermark(), watermarkSequence: 2.5 },
      { ...watermark(), stoppedAt: '2026-08-31T09:10:11.123000Z' },
      { ...watermark(), purgedAt: '2026-08-31T09:10:12.456000Z' },
      { ...watermark(), purgedAt: '2026-08-31T09:10:10.456Z' },
      { ...watermark(), reason: 'private free form' },
      null,
    ];
    for (const candidate of invalid) {
      const harness = purgeHarness();
      await expect(
        applyLocalPilotPurgeWatermark(
          harness.provider,
          COORDINATES,
          candidate as LocalPilotPurgeWatermark,
        ),
      ).rejects.toEqual(new LocalPilotPurgeValidationError());
      expect(harness.provider.connectCount).toBe(0);
    }

    const accessor = Object.defineProperty({}, 'purgeRequestId', {
      enumerable: true,
      get: () => PURGE_REQUEST_ID,
    });
    const harness = purgeHarness();
    await expect(
      applyLocalPilotPurgeWatermark(
        harness.provider,
        COORDINATES,
        accessor as LocalPilotPurgeWatermark,
      ),
    ).rejects.toEqual(new LocalPilotPurgeValidationError());
    expect(harness.provider.connectCount).toBe(0);
  });

  it('fails closed on identity drift and never invokes the routine', async () => {
    const harness = purgeHarness({}, { identityOk: false });
    const error = await applyLocalPilotPurgeWatermark(
      harness.provider,
      COORDINATES,
      watermark(),
    ).catch((caught: unknown) => caught);

    expect(error).toEqual(new LocalPilotPurgeAttestationError());
    expect(
      harness.client.commands.some(({ text }) =>
        text.includes('FROM "pilot_schema_test".pa_local_pilot_apply_purge_watermark('),
      ),
    ).toBe(false);
    expect(harness.client.commands.at(-1)?.text).toBe('ROLLBACK');
    expect(harness.client.releases).toHaveLength(1);
    expect(harness.client.releases[0]).toBeInstanceOf(Error);

    const failedRollback = purgeHarness(
      {},
      { identityOk: false, rollbackError: new Error('rollback failed') },
    );
    await expect(
      applyLocalPilotPurgeWatermark(failedRollback.provider, COORDINATES, watermark()),
    ).rejects.toEqual(new LocalPilotPurgePersistenceError());

    const failedRelease = purgeHarness(
      {},
      { identityOk: false, releaseError: new Error('release failed') },
    );
    await expect(
      applyLocalPilotPurgeWatermark(failedRelease.provider, COORDINATES, watermark()),
    ).rejects.toEqual(new LocalPilotPurgePersistenceError());
  });

  it('fails closed on exact catalog drift before identity attestation or routine invocation', async () => {
    const harness = purgeHarness({}, { catalogOk: false });

    await expect(
      applyLocalPilotPurgeWatermark(harness.provider, COORDINATES, watermark()),
    ).rejects.toEqual(new LocalPilotPurgeAttestationError());

    expect(harness.client.commands.map(({ text }) => text)).toEqual([
      'BEGIN ISOLATION LEVEL SERIALIZABLE',
      expect.stringContaining('AS contract_ok'),
      'ROLLBACK',
    ]);
    expect(
      harness.client.commands.some(({ text }) =>
        text.includes('FROM "pilot_schema_test".pa_local_pilot_apply_purge_watermark('),
      ),
    ).toBe(false);
  });

  it('rolls back malformed routine output and redacts the database failure', async () => {
    const malformed = purgeHarness({ purge_epoch: '2' });
    await expect(
      applyLocalPilotPurgeWatermark(malformed.provider, COORDINATES, watermark()),
    ).rejects.toEqual(new LocalPilotPurgePersistenceError());
    expect(malformed.client.commands.at(-1)?.text).toBe('ROLLBACK');

    const mismatchedFrozenTime = purgeHarness({ purged_at: '2026-08-31T09:10:12.457Z' });
    await expect(
      applyLocalPilotPurgeWatermark(mismatchedFrozenTime.provider, COORDINATES, watermark()),
    ).rejects.toEqual(new LocalPilotPurgePersistenceError());
    expect(mismatchedFrozenTime.client.commands.at(-1)?.text).toBe('ROLLBACK');

    const failed = purgeHarness({}, { routineError: new Error('secret database detail') });
    const error = await applyLocalPilotPurgeWatermark(
      failed.provider,
      COORDINATES,
      watermark(),
    ).catch((caught: unknown) => caught);
    expect(error).toEqual(new LocalPilotPurgePersistenceError());
    expect(JSON.stringify(error)).not.toContain('secret database detail');
    expect(failed.client.commands.at(-1)?.text).toBe('ROLLBACK');
  });

  it('surfaces only commit-uncertain failure distinctly and destroys without rollback', async () => {
    const harness = purgeHarness({}, { commitError: new Error('connection lost after commit') });
    const error = await applyLocalPilotPurgeWatermark(
      harness.provider,
      COORDINATES,
      watermark(),
    ).catch((caught: unknown) => caught);
    expect(error).toEqual(new LocalPilotPurgeCommitOutcomeUnknownError());

    expect(harness.provider.connectCount).toBe(1);
    expect(harness.client.commands.filter(({ text }) => text === 'COMMIT')).toHaveLength(1);
    expect(harness.client.commands.some(({ text }) => text === 'ROLLBACK')).toBe(false);
    expect(harness.client.releases).toHaveLength(1);
    expect(harness.client.releases[0]).toBeInstanceOf(Error);
    expect(JSON.stringify(error)).not.toContain('connection lost after commit');

    const invalidCompletion = purgeHarness({}, { commitCommand: 'UPDATE' });
    await expect(
      applyLocalPilotPurgeWatermark(invalidCompletion.provider, COORDINATES, watermark()),
    ).rejects.toEqual(new LocalPilotPurgeCommitOutcomeUnknownError());
    expect(invalidCompletion.client.commands.some(({ text }) => text === 'ROLLBACK')).toBe(false);

    const preDispatch = purgeHarness(
      {},
      { commitSynchronousError: new Error('commit was never dispatched') },
    );
    await expect(
      applyLocalPilotPurgeWatermark(preDispatch.provider, COORDINATES, watermark()),
    ).rejects.toEqual(new LocalPilotPurgePersistenceError());
    expect(preDispatch.client.commands.some(({ text }) => text === 'ROLLBACK')).toBe(true);

    const controller = new AbortController();
    const preDispatchAbort = purgeHarness({}, { afterRoutine: () => controller.abort() });
    await expect(
      applyLocalPilotPurgeWatermark(
        preDispatchAbort.provider,
        COORDINATES,
        watermark(),
        controller.signal,
      ),
    ).rejects.toEqual(new LocalPilotPurgePersistenceError());
    expect(preDispatchAbort.client.commands.some(({ text }) => text === 'COMMIT')).toBe(false);
  });
});

function watermark(): LocalPilotPurgeWatermark {
  return Object.freeze({
    purgeRequestId: PURGE_REQUEST_ID,
    householdId: HOUSEHOLD_ID,
    deletionRequestId: DELETION_REQUEST_ID,
    requestedByMemberId: HUSBAND_ID,
    stopUseEpoch: 1,
    purgeEpoch: 1,
    watermarkSequence: 2,
    stoppedAt: STOPPED_AT,
    purgedAt: PURGED_AT,
  });
}

type PurgeRow = Readonly<{
  purge_request_id: unknown;
  household_id: unknown;
  deletion_request_id: unknown;
  requested_by_member_id: unknown;
  stop_use_epoch: unknown;
  purge_epoch: unknown;
  watermark_sequence: unknown;
  status: unknown;
  stopped_at: unknown;
  purged_at: unknown;
}>;

function purgeHarness(
  overrides: Partial<PurgeRow> = {},
  behavior: Readonly<{
    afterRoutine?: () => void;
    catalogOk?: boolean;
    identityOk?: boolean;
    routineError?: Error;
    commitError?: Error;
    commitCommand?: string;
    commitSynchronousError?: Error;
    releaseError?: Error;
    rollbackError?: Error;
  }> = {},
) {
  const client = new FakePurgeClient(overrides, behavior);
  const provider = new FakePurgeProvider(client);
  return { client, provider };
}

class FakePurgeProvider implements MigrationConnectionProvider {
  connectCount = 0;

  constructor(private readonly client: FakePurgeClient) {}

  async connect(): Promise<MigrationClient> {
    this.connectCount += 1;
    return this.client;
  }
}

class FakePurgeClient implements MigrationClient {
  readonly commands: Array<Readonly<{ text: string; values?: readonly unknown[] }>> = [];
  readonly releases: Array<Error | boolean | undefined> = [];

  constructor(
    private readonly overrides: Partial<PurgeRow>,
    private readonly behavior: Readonly<{
      afterRoutine?: () => void;
      catalogOk?: boolean;
      identityOk?: boolean;
      routineError?: Error;
      commitError?: Error;
      commitCommand?: string;
      commitSynchronousError?: Error;
      releaseError?: Error;
      rollbackError?: Error;
    }>,
  ) {}

  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.commands.push({ text, ...(values === undefined ? {} : { values }) });
    if (text === 'BEGIN ISOLATION LEVEL SERIALIZABLE') {
      return Promise.resolve(command<R>('BEGIN'));
    }
    if (text === 'ROLLBACK') {
      if (this.behavior.rollbackError !== undefined) {
        return Promise.reject(this.behavior.rollbackError);
      }
      return Promise.resolve(command<R>('ROLLBACK'));
    }
    if (text === 'COMMIT') {
      if (this.behavior.commitSynchronousError !== undefined) {
        throw this.behavior.commitSynchronousError;
      }
      if (this.behavior.commitError !== undefined) {
        return Promise.reject(this.behavior.commitError);
      }
      return Promise.resolve(command<R>(this.behavior.commitCommand ?? 'COMMIT'));
    }
    if (text.includes('AS contract_ok')) {
      return Promise.resolve(
        rows([{ contract_ok: this.behavior.catalogOk ?? true }] as unknown as R[]),
      );
    }
    if (text.includes('AS identity_ok')) {
      return Promise.resolve(
        rows([{ identity_ok: this.behavior.identityOk ?? true }] as unknown as R[]),
      );
    }
    if (!text.includes('pa_local_pilot_apply_purge_watermark(')) throw new Error('bad SQL');
    if (this.behavior.routineError !== undefined) {
      return Promise.reject(this.behavior.routineError);
    }
    const row: PurgeRow = {
      purge_request_id: PURGE_REQUEST_ID,
      household_id: HOUSEHOLD_ID,
      deletion_request_id: DELETION_REQUEST_ID,
      requested_by_member_id: HUSBAND_ID,
      stop_use_epoch: '1',
      purge_epoch: '1',
      watermark_sequence: '2',
      status: 'active_payload_purged',
      stopped_at: STOPPED_AT,
      purged_at: PURGED_AT,
      ...this.overrides,
    };
    this.behavior.afterRoutine?.();
    return Promise.resolve(rows([row as unknown as R]));
  }

  release(error?: Error | boolean): void {
    this.releases.push(error);
    if (this.behavior.releaseError !== undefined) throw this.behavior.releaseError;
  }
}

function command<R extends QueryResultRow>(name: string): QueryResult<R> {
  return { command: name, rowCount: null, oid: 0, fields: [], rows: [] };
}

function rows<R extends QueryResultRow>(values: R[]): QueryResult<R> {
  return { command: 'SELECT', rowCount: values.length, oid: 0, fields: [], rows: values };
}

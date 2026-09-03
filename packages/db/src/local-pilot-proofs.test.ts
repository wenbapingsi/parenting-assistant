import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it, vi } from 'vitest';

import {
  consumeLocalPilotLoginProof,
  issueLocalPilotLoginProof,
  LocalPilotLoginProofPersistenceError,
  LocalPilotLoginProofValidationError,
  type LocalPilotLoginProofRecord,
} from './local-pilot-proofs.js';
import type { MigrationClient, MigrationConnectionProvider } from './sql-migrations.js';

const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_schema_test',
});
const RECORD = Object.freeze({
  jtiFingerprint: 'a'.repeat(64),
  householdId: '00000000-0000-7000-8000-000000000001',
  memberId: '00000000-0000-7000-8000-000000000011',
  memberVersion: 1,
  purpose: 'local_pilot_login',
  audience: 'https://127.0.0.1:3443',
  issuedAt: '2026-08-28T04:00:00.000Z',
  notBefore: '2026-08-28T04:00:00.000Z',
  expiresAt: '2026-08-28T04:05:00.000Z',
} satisfies LocalPilotLoginProofRecord);
const RECORD_VALUES = [
  RECORD.jtiFingerprint,
  RECORD.householdId,
  RECORD.memberId,
  RECORD.memberVersion,
  RECORD.purpose,
  RECORD.audience,
  RECORD.issuedAt,
  RECORD.notBefore,
  RECORD.expiresAt,
] as const;

describe('durable local-pilot login proof persistence', () => {
  it('attests the direct issuer and commits only the exact public claims plus fingerprint', async () => {
    const client = new RecordingProofClient();
    const { connect, provider } = providerFor(client);

    await expect(issueLocalPilotLoginProof(provider, COORDINATES, RECORD)).resolves.toBe(true);

    expect(connect).toHaveBeenCalledOnce();
    expect(client.commands.map(({ text }) => classify(text))).toEqual([
      'begin',
      'catalog-attestation',
      'issuer-identity',
      'issue',
      'commit',
    ]);
    const issue = client.commands.find(({ text }) => classify(text) === 'issue');
    expect(issue?.values).toEqual(RECORD_VALUES);
    expect(issue?.text).toContain('pa_local_pilot_issue_login_proof');
    expect(issue?.text).not.toMatch(/bearer|signature|raw_jti|credential|family/iu);
    const issuerIdentity = client.commands.find(({ text }) => classify(text) === 'issuer-identity');
    expect(issuerIdentity?.values).toEqual([COORDINATES.issuerRole, COORDINATES.schemaName]);
    expect(client.releases).toEqual([expect.any(Error)]);
  });

  it('returns false for an exact durable duplicate without replacing it', async () => {
    const client = new RecordingProofClient();
    client.issued = false;

    await expect(
      issueLocalPilotLoginProof(providerFor(client).provider, COORDINATES, RECORD),
    ).resolves.toBe(false);
    expect(client.commands.at(-1)?.text).toBe('COMMIT');
    expect(client.releases).toEqual([expect.any(Error)]);
  });

  it('atomically returns the exact principal once and maps zero rows to replay denial', async () => {
    const first = new RecordingProofClient();
    first.consumedRows = [
      {
        principal_household_id: RECORD.householdId,
        principal_member_id: RECORD.memberId,
        principal_member_version: RECORD.memberVersion,
      },
    ];

    await expect(
      consumeLocalPilotLoginProof(providerFor(first).provider, COORDINATES, RECORD),
    ).resolves.toEqual({
      householdId: RECORD.householdId,
      memberId: RECORD.memberId,
      memberVersion: RECORD.memberVersion,
    });
    expect(first.commands.map(({ text }) => classify(text))).toEqual([
      'begin',
      'catalog-attestation',
      'consume',
      'commit',
    ]);
    expect(first.commands.find(({ text }) => classify(text) === 'consume')?.values).toEqual(
      RECORD_VALUES,
    );

    const replay = new RecordingProofClient();
    await expect(
      consumeLocalPilotLoginProof(providerFor(replay).provider, COORDINATES, RECORD),
    ).resolves.toBeUndefined();
    expect(replay.commands.at(-1)?.text).toBe('COMMIT');
    expect(replay.releases).toEqual([expect.any(Error)]);
  });

  it('rejects malformed or expanded claim records before acquiring a connection', async () => {
    const connect = vi.fn<MigrationConnectionProvider['connect']>();
    const provider = { connect };
    const invalid: unknown[] = [
      { ...RECORD, jtiFingerprint: 'A'.repeat(64) },
      { ...RECORD, householdId: 'not-a-uuid' },
      { ...RECORD, memberId: RECORD.householdId },
      { ...RECORD, memberVersion: 0 },
      { ...RECORD, memberVersion: 1.5 },
      { ...RECORD, purpose: 'other' },
      { ...RECORD, audience: 'http://127.0.0.1:3443' },
      { ...RECORD, audience: 'https://localhost:3443' },
      { ...RECORD, audience: 'https://127.0.0.1:65536' },
      { ...RECORD, issuedAt: '2026-08-28T04:00:00Z' },
      { ...RECORD, notBefore: '2026-08-28T03:59:59.999Z' },
      { ...RECORD, expiresAt: RECORD.notBefore },
      { ...RECORD, expiresAt: '2026-08-28T04:15:00.001Z' },
      { ...RECORD, bearer: 'forbidden' },
      Object.assign(Object.create({ inherited: true }) as object, RECORD),
    ];

    for (const input of invalid) {
      await expect(
        issueLocalPilotLoginProof(provider, COORDINATES, input as LocalPilotLoginProofRecord),
      ).rejects.toEqual(new LocalPilotLoginProofValidationError());
      await expect(
        consumeLocalPilotLoginProof(provider, COORDINATES, input as LocalPilotLoginProofRecord),
      ).rejects.toEqual(new LocalPilotLoginProofValidationError());
    }
    expect(connect).not.toHaveBeenCalled();
  });

  it('does not invoke accessors while checking the exact record shape', async () => {
    const getter = vi.fn(() => RECORD.jtiFingerprint);
    const input = Object.defineProperties(
      { ...RECORD },
      { jtiFingerprint: { enumerable: true, get: getter } },
    );
    const { connect, provider } = providerFor(new RecordingProofClient());

    await expect(issueLocalPilotLoginProof(provider, COORDINATES, input)).rejects.toEqual(
      new LocalPilotLoginProofValidationError(),
    );
    expect(getter).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('rolls back and destroys the connection behind one fixed persistence error', async () => {
    const client = new RecordingProofClient();
    client.failAt = 'issue';

    const failure = await issueLocalPilotLoginProof(
      providerFor(client).provider,
      COORDINATES,
      RECORD,
    ).catch((error: unknown) => error);
    expect(failure).toEqual(new LocalPilotLoginProofPersistenceError());
    expect(JSON.stringify(failure)).not.toContain('database secret detail');
    expect(client.commands.map(({ text }) => classify(text))).toEqual([
      'begin',
      'catalog-attestation',
      'issuer-identity',
      'issue',
      'rollback',
    ]);
    expect(client.releases).toEqual([expect.any(Error)]);
  });

  it('maps cancellation to the fixed error and never acquires an already-aborted connection', async () => {
    const controller = new AbortController();
    controller.abort(new Error('private abort reason'));
    const { connect, provider } = providerFor(new RecordingProofClient());

    const failure = await consumeLocalPilotLoginProof(
      provider,
      COORDINATES,
      RECORD,
      controller.signal,
    ).catch((error: unknown) => error);
    expect(failure).toEqual(new LocalPilotLoginProofPersistenceError());
    expect(JSON.stringify(failure)).not.toContain('private abort reason');
    expect(connect).not.toHaveBeenCalled();
  });

  it.each(['catalog-attestation', 'issue'] as const)(
    'aborts a pending %s query, destroys its connection, and never commits later',
    async (pendingAt) => {
      const controller = new AbortController();
      const client = new RecordingProofClient();
      client.pendingAt = pendingAt;
      const operation = issueLocalPilotLoginProof(
        providerFor(client).provider,
        COORDINATES,
        RECORD,
        controller.signal,
      );
      await vi.waitFor(() => {
        expect(client.commands.some(({ text }) => classify(text) === pendingAt)).toBe(true);
      });

      controller.abort(new Error('private pending query timeout'));
      await expect(operation).rejects.toEqual(new LocalPilotLoginProofPersistenceError());
      expect(client.releases).toEqual([expect.any(Error)]);
      expect(client.commands.some(({ text }) => classify(text) === 'commit')).toBe(false);

      client.pending.resolve(
        pendingAt === 'catalog-attestation'
          ? result('SELECT', [{ contract_ok: true }])
          : result('SELECT', [{ issued: true }]),
      );
      await Promise.resolve();
      expect(client.commands.some(({ text }) => classify(text) === 'commit')).toBe(false);
    },
  );

  it('returns promptly on a pending connect and destroys the late physical client', async () => {
    const controller = new AbortController();
    const client = new RecordingProofClient();
    const connecting = deferred<MigrationClient>();
    const connect = vi.fn<MigrationConnectionProvider['connect']>(() => connecting.promise);
    const operation = consumeLocalPilotLoginProof(
      { connect },
      COORDINATES,
      RECORD,
      controller.signal,
    );
    await vi.waitFor(() => expect(connect).toHaveBeenCalledOnce());

    controller.abort();
    await expect(operation).rejects.toEqual(new LocalPilotLoginProofPersistenceError());
    expect(client.commands).toEqual([]);
    connecting.resolve(client);
    await vi.waitFor(() => expect(client.releases).toEqual([expect.any(Error)]));
    expect(client.commands).toEqual([]);
  });

  it('destroys an uncertain pending COMMIT when the deadline aborts', async () => {
    const controller = new AbortController();
    const client = new RecordingProofClient();
    client.pendingAt = 'commit';
    const operation = issueLocalPilotLoginProof(
      providerFor(client).provider,
      COORDINATES,
      RECORD,
      controller.signal,
    );
    await vi.waitFor(() => {
      expect(client.commands.some(({ text }) => classify(text) === 'commit')).toBe(true);
    });

    controller.abort();
    await expect(operation).rejects.toEqual(new LocalPilotLoginProofPersistenceError());
    expect(client.releases).toEqual([expect.any(Error)]);
    client.pending.resolve(result('COMMIT', []));
    await Promise.resolve();
    expect(client.releases).toHaveLength(1);
  });
});

type ProofCommand = Readonly<{ text: string; values?: readonly unknown[] }>;

class RecordingProofClient implements MigrationClient {
  readonly commands: ProofCommand[] = [];
  readonly releases: (Error | boolean | undefined)[] = [];
  issued = true;
  consumedRows: QueryResultRow[] = [];
  failAt: 'issue' | undefined;
  pendingAt: ReturnType<typeof classify> | undefined;
  readonly pending = deferred<QueryResult<QueryResultRow>>();

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.commands.push(values === undefined ? { text } : { text, values });
    const kind = classify(text);
    if (kind === this.pendingAt) {
      return (await this.pending.promise) as QueryResult<R>;
    }
    if (kind === 'issue' && this.failAt === 'issue') {
      throw new Error('database secret detail');
    }
    if (kind === 'catalog-attestation') {
      return result('SELECT', [{ contract_ok: true }]) as unknown as QueryResult<R>;
    }
    if (kind === 'issuer-identity') {
      return result('SELECT', [{ identity_ok: true }]) as unknown as QueryResult<R>;
    }
    if (kind === 'issue') {
      return result('SELECT', [{ issued: this.issued }]) as unknown as QueryResult<R>;
    }
    if (kind === 'consume') {
      return result('SELECT', this.consumedRows) as unknown as QueryResult<R>;
    }
    return result(kind === 'rollback' ? 'ROLLBACK' : kind === 'commit' ? 'COMMIT' : 'BEGIN', []);
  }

  release(error?: Error | boolean): void {
    this.releases.push(error);
  }
}

function providerFor(client: RecordingProofClient): Readonly<{
  connect: ReturnType<typeof vi.fn<MigrationConnectionProvider['connect']>>;
  provider: MigrationConnectionProvider;
}> {
  const connect = vi.fn<MigrationConnectionProvider['connect']>().mockResolvedValue(client);
  return { connect, provider: { connect } };
}

function classify(
  text: string,
):
  | 'begin'
  | 'catalog-attestation'
  | 'issuer-identity'
  | 'issue'
  | 'consume'
  | 'commit'
  | 'rollback' {
  if (text === 'BEGIN') return 'begin';
  if (text === 'COMMIT') return 'commit';
  if (text === 'ROLLBACK') return 'rollback';
  if (text.includes('WITH runtime_role AS')) return 'catalog-attestation';
  if (text.includes('AS identity_ok')) return 'issuer-identity';
  if (text.includes('pa_local_pilot_issue_login_proof')) return 'issue';
  return 'consume';
}

function result<R extends QueryResultRow>(command: string, rows: R[]): QueryResult<R> {
  return {
    command,
    rowCount: rows.length,
    oid: 0,
    rows,
    fields: [],
  };
}

function deferred<T>(): Readonly<{
  promise: Promise<T>;
  reject: (error: unknown) => void;
  resolve: (value: T) => void;
}> {
  let resolve: ((value: T) => void) | undefined;
  let reject: ((error: unknown) => void) | undefined;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return {
    promise,
    resolve: (value) => resolve?.(value),
    reject: (error) => reject?.(error),
  };
}

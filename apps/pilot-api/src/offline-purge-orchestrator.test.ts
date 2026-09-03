import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import {
  chmod,
  lstat,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspect } from 'node:util';

import type { QueryResult, QueryResultRow } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';

import type { MigrationClient, MigrationConnectionProvider } from '@parenting-assistant/db';

import {
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME,
  LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME,
  publishLocalPilotOfflineColdArchive,
} from './offline-cold-archive.js';
import {
  LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE,
  LOCAL_PILOT_OFFLINE_PURGE_MAX_DATABASE_ATTEMPTS,
  LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED,
  LOCAL_PILOT_OFFLINE_PURGE_PHASE,
  LocalPilotOfflinePurgeOrchestrationError,
  type LocalPilotOfflinePurgeOrchestrationInput,
  orchestrateLocalPilotOfflinePurge,
} from './offline-purge-orchestrator.js';
import {
  createLocalPilotPurgeRootBinding,
  type LocalPilotPurgeRootBinding,
} from './offline-purge-root-binding.js';
import { LOCAL_PILOT_MIGRATIONS } from './offline-synthetic-contract.js';
import {
  initializeLocalPilotOfflinePurgeWatermarkRoot,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
  LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME,
  type LocalPilotDeletionWatermarkInput,
  type LocalPilotPurgeWatermarkMigrations,
  publishLocalPilotOfflineDeletionWatermark,
} from './offline-purge-watermark.js';

const UID = process.geteuid?.() ?? process.getuid?.() ?? 0;
const GID = process.getegid?.() ?? process.getgid?.() ?? 0;
const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000041';
const HUSBAND_ID = '00000000-0000-7000-8000-000000000042';
const DELETION_REQUEST_ID = '00000000-0000-7000-8000-000000000098';
const PURGE_REQUEST_ID = '00000000-0000-7000-8000-000000000099';
const STOPPED_AT = '2025-09-01T01:02:03.004Z';
const PURGED_AT = '2025-09-01T01:03:04.005Z';
const KEY = Buffer.from('11'.repeat(32), 'hex');
const ROOT_BINDING_PLAINTEXT = Buffer.from('synthetic-root-binding-fixture-v1', 'utf8');
const MIGRATIONS = LOCAL_PILOT_MIGRATIONS as LocalPilotPurgeWatermarkMigrations;
const DELETION_RECEIPT = Object.freeze({
  deletionRequestId: DELETION_REQUEST_ID,
  householdId: HOUSEHOLD_ID,
  requestedByMemberId: HUSBAND_ID,
  stopUseEpoch: 1 as const,
  stoppedAt: STOPPED_AT,
});
const MAINTENANCE_COORDINATES = Object.freeze({
  issuerRole: 'parenting_pilot_synthetic_issuer_v1',
  maintenanceRole: 'parenting_pilot_synthetic_maintenance_v1',
  runtimeRole: 'parenting_pilot_synthetic_runtime_v1',
  schemaName: 'local_pilot_synthetic_v1',
});
const EXPECTED_RESULT = Object.freeze({
  purgeRequestId: PURGE_REQUEST_ID,
  householdId: HOUSEHOLD_ID,
  deletionRequestId: DELETION_REQUEST_ID,
  requestedByMemberId: HUSBAND_ID,
  stopUseEpoch: 1 as const,
  purgeEpoch: 1 as const,
  watermarkSequence: 2 as const,
  status: 'active_payload_purged' as const,
  stoppedAt: STOPPED_AT,
  purgedAt: PURGED_AT,
});
const DELETION_INPUT: LocalPilotDeletionWatermarkInput = Object.freeze({
  migrations: MIGRATIONS,
  deletionReceipt: DELETION_RECEIPT,
  purgeRequestId: PURGE_REQUEST_ID,
  purgedAt: PURGED_AT,
});

const temporaryParents: string[] = [];
const rootBindings = new Map<string, LocalPilotPurgeRootBinding>();

afterEach(async () => {
  rootBindings.clear();
  await Promise.all(
    temporaryParents.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe('crash-safe offline purge orchestration', () => {
  it('publishes deletion before the database call and returns only after sequence 2 is durable', async () => {
    const root = await newWatermarkRoot();
    const provider = new MockMaintenanceProvider(['success']);
    const callerKeyBefore = Buffer.from(KEY);

    await expect(orchestrateLocalPilotOfflinePurge(input(root, provider))).resolves.toEqual(
      EXPECTED_RESULT,
    );

    expect(await readdir(root)).toEqual([
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
    ]);
    expect(provider.connectCount).toBe(1);
    expect(provider.observedDeletionBeforeRoutine).toEqual([true]);
    expect(provider.watermarks).toEqual([expectedDatabaseValues()]);
    expect(provider.receiptKeys.size).toBe(1);
    expect(KEY).toEqual(callerKeyBefore);

    const final = JSON.parse(
      await readFile(join(root, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME), 'utf8'),
    ) as Record<string, unknown>;
    expect(final).toMatchObject({
      purge_request_id: PURGE_REQUEST_ID,
      status: 'active_payload_purged',
      purged_at: PURGED_AT,
      watermark_sequence: 2,
    });
  });

  it.each([
    LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE.afterDeletionWatermark,
    LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE.beforeDatabase,
    LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE.afterDatabaseResult,
    LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE.beforeFinalWatermark,
  ])('resumes safely after the fixed %s crash stage', async (stage) => {
    const root = await newWatermarkRoot();
    const provider = new MockMaintenanceProvider(['success', 'success']);

    await expect(orchestrateLocalPilotOfflinePurge(input(root, provider, stage))).rejects.toThrow(
      LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED,
    );
    expect(await readdir(root)).toEqual([LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME]);

    await expect(orchestrateLocalPilotOfflinePurge(input(root, provider))).resolves.toEqual(
      EXPECTED_RESULT,
    );
    expect(await readdir(root)).toEqual([
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
    ]);
    const databaseCompletedBeforeCrash =
      stage === LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE.afterDatabaseResult ||
      stage === LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE.beforeFinalWatermark;
    expect(provider.connectCount).toBe(databaseCompletedBeforeCrash ? 2 : 1);
    expect(provider.watermarks).toHaveLength(databaseCompletedBeforeCrash ? 2 : 1);
    expect(provider.receiptKeys.size).toBe(1);
    expect(provider.watermarks.every((value) => sameValues(value, expectedDatabaseValues()))).toBe(
      true,
    );
  });

  it('binds the purge request ID and frozen completion time in sequence 1 across restart', async () => {
    const root = await newWatermarkRoot();
    const crashed = new MockMaintenanceProvider(['success']);
    await expect(
      orchestrateLocalPilotOfflinePurge(
        input(root, crashed, LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE.afterDeletionWatermark),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED);
    expect(crashed.connectCount).toBe(0);

    for (const changed of [
      { purgeRequestId: '00000000-0000-7000-8000-000000000097' },
      { purgedAt: '2025-09-01T01:03:04.006Z' },
    ] as const) {
      const resumed = new MockMaintenanceProvider(['success']);
      await expect(
        orchestrateLocalPilotOfflinePurge(Object.freeze({ ...input(root, resumed), ...changed })),
      ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED);
      expect(resumed.connectCount).toBe(0);
    }
  });

  it('reattests the database on a completed restart without replacing sequence 2', async () => {
    const root = await newWatermarkRoot();
    const provider = new MockMaintenanceProvider(['success', 'success']);
    await orchestrateLocalPilotOfflinePurge(input(root, provider));
    const finalPath = join(root, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME);
    const before = await lstat(finalPath, { bigint: true });
    const beforeBytes = await readFile(finalPath);

    await expect(orchestrateLocalPilotOfflinePurge(input(root, provider))).resolves.toEqual(
      EXPECTED_RESULT,
    );

    const after = await lstat(finalPath, { bigint: true });
    expect(provider.connectCount).toBe(2);
    expect(provider.receiptKeys.size).toBe(1);
    expect(after.dev).toBe(before.dev);
    expect(after.ino).toBe(before.ino);
    expect(await readFile(finalPath)).toEqual(beforeBytes);
  });

  it('never treats a tampered record, gap, rollback mismatch or extra entry as empty', async () => {
    const tampered = await deletionOnlyWatermarkRoot();
    const tamperedPath = join(tampered, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME);
    const parsed = JSON.parse(await readFile(tamperedPath, 'utf8')) as Record<string, unknown>;
    await replacePrivateFile(tamperedPath, { ...parsed, stopped_at: '2025-09-01T01:02:03.005Z' });

    const gap = await newWatermarkRoot();
    await writeFile(join(gap, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME), '{}', {
      mode: 0o400,
    });

    const extra = await deletionOnlyWatermarkRoot();
    await writeFile(join(extra, '0000000000000003.json'), '{}', { mode: 0o400 });

    for (const root of [tampered, gap, extra]) {
      const provider = new MockMaintenanceProvider(['success']);
      await expect(orchestrateLocalPilotOfflinePurge(input(root, provider))).rejects.toThrow(
        LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED,
      );
      expect(provider.connectCount).toBe(0);
    }
  });

  it('does not retry a database receipt mismatch, ordinary persistence or attestation failure', async () => {
    for (const outcome of ['mismatch', 'persistence', 'attestation'] as const) {
      const root = await newWatermarkRoot();
      const provider = new MockMaintenanceProvider([outcome, 'success']);
      await expect(orchestrateLocalPilotOfflinePurge(input(root, provider))).rejects.toThrow(
        LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED,
      );
      expect(provider.connectCount).toBe(1);
      expect(await readdir(root)).toEqual([LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME]);
    }
  });

  it('retries only an unknown COMMIT outcome once with identical fields and a fresh connection', async () => {
    const recoveredRoot = await newWatermarkRoot();
    const recovered = new MockMaintenanceProvider(['commit_unknown', 'success']);
    await expect(
      orchestrateLocalPilotOfflinePurge(input(recoveredRoot, recovered)),
    ).resolves.toEqual(EXPECTED_RESULT);
    expect(LOCAL_PILOT_OFFLINE_PURGE_MAX_DATABASE_ATTEMPTS).toBe(2);
    expect(recovered.connectCount).toBe(2);
    expect(recovered.clients).toHaveLength(2);
    expect(recovered.clients[0]).not.toBe(recovered.clients[1]);
    expect(recovered.watermarks).toEqual([expectedDatabaseValues(), expectedDatabaseValues()]);
    expect(recovered.receiptKeys.size).toBe(1);

    const boundedRoot = await newWatermarkRoot();
    const bounded = new MockMaintenanceProvider(['commit_unknown', 'commit_unknown', 'success']);
    await expect(orchestrateLocalPilotOfflinePurge(input(boundedRoot, bounded))).rejects.toThrow(
      LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED,
    );
    expect(bounded.connectCount).toBe(2);
    expect(bounded.watermarks).toHaveLength(2);
    expect(await readdir(boundedRoot)).toEqual([
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
    ]);

    await expect(orchestrateLocalPilotOfflinePurge(input(boundedRoot, bounded))).resolves.toEqual(
      EXPECTED_RESULT,
    );
    expect(bounded.connectCount).toBe(3);
    expect(bounded.receiptKeys.size).toBe(1);
  });

  it('fails closed when final publication is obstructed and resumes after exact repair', async () => {
    const root = await newWatermarkRoot();
    const unexpected = join(root, 'unexpected');
    const obstructed = new MockMaintenanceProvider(['success'], async () => {
      await writeFile(unexpected, 'x', { mode: 0o400, flag: 'wx' });
    });

    await expect(orchestrateLocalPilotOfflinePurge(input(root, obstructed))).rejects.toThrow(
      LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED,
    );
    expect(obstructed.connectCount).toBe(1);
    expect(await readdir(root)).toEqual([
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
      'unexpected',
    ]);

    await unlink(unexpected);
    const recovered = new MockMaintenanceProvider(['success']);
    await expect(orchestrateLocalPilotOfflinePurge(input(root, recovered))).resolves.toEqual(
      EXPECTED_RESULT,
    );
  });

  it('rejects non-frozen/non-exact authority and arbitrary failure injection before I/O', async () => {
    const root = await newWatermarkRoot();
    const provider = new MockMaintenanceProvider(['success']);
    const valid = input(root, provider);
    const invalid: unknown[] = [
      { ...valid, extra: true },
      { ...valid, deletionReceipt: { ...DELETION_RECEIPT } },
      { ...valid, migrations: [...MIGRATIONS] },
      { ...valid, failureStage: () => undefined },
      { ...valid, purgedAt: '2025-09-01T01:03:04Z' },
      { ...valid, purgeRequestId: DELETION_REQUEST_ID },
      {
        ...valid,
        maintenanceCoordinates: { ...MAINTENANCE_COORDINATES, maintenanceRole: 'postgres' },
      },
    ];
    for (const candidate of invalid) {
      await expect(
        orchestrateLocalPilotOfflinePurge(candidate as LocalPilotOfflinePurgeOrchestrationInput),
      ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED);
    }
    expect(provider.connectCount).toBe(0);
    expect(await readdir(root)).toEqual([]);
  });

  it('validates the five-root binding before sequence 1 and keeps replay read-only for the chain', async () => {
    const blockedRoot = await newWatermarkRoot();
    await mkdir(bindingFor(blockedRoot).roots.quarantine.path, { mode: 0o700 });
    const blocked = new MockMaintenanceProvider(['success']);
    await expect(orchestrateLocalPilotOfflinePurge(input(blockedRoot, blocked))).rejects.toThrow(
      LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED,
    );
    expect(blocked.connectCount).toBe(0);
    expect(await readdir(blockedRoot)).toEqual([]);

    const completedRoot = await newWatermarkRoot();
    await orchestrateLocalPilotOfflinePurge(
      input(completedRoot, new MockMaintenanceProvider(['success'])),
    );
    const before = await Promise.all(
      [
        LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
        LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
      ].map((name) => readFile(join(completedRoot, name))),
    );
    await mkdir(bindingFor(completedRoot).roots.quarantine.path, { mode: 0o700 });
    const replay = new MockMaintenanceProvider(['success']);
    await expect(
      orchestrateLocalPilotOfflinePurge(
        Object.freeze({
          ...input(completedRoot, replay),
          phase: LOCAL_PILOT_OFFLINE_PURGE_PHASE.quarantineReplay,
        }),
      ),
    ).resolves.toEqual(EXPECTED_RESULT);
    expect(replay.connectCount).toBe(1);
    await expect(
      Promise.all(
        [
          LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
          LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
        ].map((name) => readFile(join(completedRoot, name))),
      ),
    ).resolves.toEqual(before);

    const incompleteRoot = await newWatermarkRoot();
    const incomplete = new MockMaintenanceProvider(['success']);
    await expect(
      orchestrateLocalPilotOfflinePurge(
        Object.freeze({
          ...input(incompleteRoot, incomplete),
          phase: LOCAL_PILOT_OFFLINE_PURGE_PHASE.quarantineReplay,
        }),
      ),
    ).rejects.toThrow(LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED);
    expect(incomplete.connectCount).toBe(0);
    expect(await readdir(incompleteRoot)).toEqual([]);
  });

  it.each(['ciphertext', 'manifest', 'completion', 'key'] as const)(
    'rejects %s inode replacement before sequence 1 and before connecting to the database',
    async (artifact) => {
      const root = await newWatermarkRoot();
      await replaceBoundArtifact(root, artifact);
      const provider = new MockMaintenanceProvider(['success']);
      await expect(orchestrateLocalPilotOfflinePurge(input(root, provider))).rejects.toThrow(
        LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED,
      );
      expect(provider.connectCount).toBe(0);
      expect(await readdir(root)).toEqual([]);

      const deletionOnly = await deletionOnlyWatermarkRoot();
      await replaceBoundArtifact(deletionOnly, artifact);
      const resumed = new MockMaintenanceProvider(['success']);
      await expect(orchestrateLocalPilotOfflinePurge(input(deletionOnly, resumed))).rejects.toThrow(
        LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED,
      );
      expect(resumed.connectCount).toBe(0);
      expect(await readdir(deletionOnly)).toEqual([
        LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
      ]);
    },
  );

  it('reattests a completed chain after its archive root is absent without requiring rollback bytes', async () => {
    const root = await newWatermarkRoot();
    await orchestrateLocalPilotOfflinePurge(input(root, new MockMaintenanceProvider(['success'])));
    const binding = bindingFor(root);
    await rename(
      binding.roots.archive.path,
      join(binding.roots.archive.parentPath, 'expired-archive'),
    );

    const provider = new MockMaintenanceProvider(['success']);
    await expect(orchestrateLocalPilotOfflinePurge(input(root, provider))).resolves.toEqual(
      EXPECTED_RESULT,
    );
    expect(provider.connectCount).toBe(1);
    expect(await readdir(root)).toEqual([
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME,
      LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_PURGE_BASENAME,
    ]);
  });

  it('uses one fixed disclosure-safe error and clears its owned key copy', async () => {
    const root = await newWatermarkRoot();
    const provider = new MockMaintenanceProvider(['attestation']);
    let observed: unknown;
    try {
      await orchestrateLocalPilotOfflinePurge(input(root, provider));
    } catch (error) {
      observed = error;
    }
    expect(observed).toBeInstanceOf(LocalPilotOfflinePurgeOrchestrationError);
    expect(String(observed)).toBe(
      'LocalPilotOfflinePurgeOrchestrationError: LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED',
    );
    expect(JSON.stringify(observed)).toBe(
      '{"name":"LocalPilotOfflinePurgeOrchestrationError","code":"LOCAL_PILOT_OFFLINE_PURGE_ORCHESTRATION_FAILED"}',
    );
    expect(inspect(observed)).not.toContain(root);
    expect(inspect(observed)).not.toContain(PURGE_REQUEST_ID);
    expect(inspect(observed)).not.toContain(KEY.toString('hex'));

    const source = await readFile(
      new URL('./offline-purge-orchestrator.ts', import.meta.url),
      'utf8',
    );
    expect(source).toContain("const watermarkKey = copyKey(input['watermarkKey'])");
    expect(source).toContain('return Buffer.from(value)');
    expect(source).toContain('input?.watermarkKey.fill(0)');
    expect(source).not.toContain('console.');
    expect(constants.O_NOFOLLOW).toBeTypeOf('number');
  });
});

type MockOutcome = 'success' | 'commit_unknown' | 'attestation' | 'persistence' | 'mismatch';

class MockMaintenanceProvider implements MigrationConnectionProvider {
  readonly clients: MockMaintenanceClient[] = [];
  readonly watermarks: unknown[][] = [];
  readonly receiptKeys = new Set<string>();
  readonly observedDeletionBeforeRoutine: boolean[] = [];
  connectCount = 0;

  constructor(
    private readonly outcomes: MockOutcome[],
    private readonly afterCommit?: () => Promise<void>,
  ) {}

  async connect(): Promise<MigrationClient> {
    const outcome = this.outcomes[this.connectCount] ?? 'success';
    this.connectCount += 1;
    const client = new MockMaintenanceClient(this, outcome, this.afterCommit);
    this.clients.push(client);
    return client;
  }

  observeRoutine(values: readonly unknown[]): void {
    const snapshot = [...values];
    this.watermarks.push(snapshot);
    this.receiptKeys.add(JSON.stringify(snapshot));
    const root = activeRootForProvider.get(this);
    this.observedDeletionBeforeRoutine.push(
      root !== undefined &&
        this.fileExists(join(root, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_DELETION_BASENAME)),
    );
  }

  private fileExists(path: string): boolean {
    return existsSync(path);
  }
}

class MockMaintenanceClient implements MigrationClient {
  readonly queries: string[] = [];
  released = false;

  constructor(
    private readonly provider: MockMaintenanceProvider,
    private readonly outcome: MockOutcome,
    private readonly afterCommit?: () => Promise<void>,
  ) {}

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<R>> {
    this.queries.push(text);
    if (text === 'BEGIN ISOLATION LEVEL SERIALIZABLE') return queryResult('BEGIN', []);
    if (text === 'ROLLBACK') return queryResult('ROLLBACK', []);
    if (text === 'COMMIT') {
      if (this.outcome === 'commit_unknown') throw new Error('mock commit response lost');
      await this.afterCommit?.();
      return queryResult('COMMIT', []);
    }
    if (text.includes('AS contract_ok')) {
      return queryResult('SELECT', [{ contract_ok: true } as unknown as R]);
    }
    if (text.includes('AS identity_ok')) {
      return queryResult('SELECT', [
        { identity_ok: this.outcome !== 'attestation' } as unknown as R,
      ]);
    }
    if (text.includes('pa_local_pilot_apply_purge_watermark(')) {
      this.provider.observeRoutine(values);
      if (this.outcome === 'persistence') throw new Error('mock persistence failure');
      const row = databaseRow(values);
      if (this.outcome === 'mismatch') row['status'] = 'wrong_status';
      return queryResult('SELECT', [row as unknown as R]);
    }
    throw new Error('unexpected mock query');
  }

  release(): void {
    this.released = true;
  }
}

const activeRootForProvider = new WeakMap<MockMaintenanceProvider, string>();

function input(
  root: string,
  provider: MockMaintenanceProvider,
  failureStage: LocalPilotOfflinePurgeOrchestrationInput['failureStage'] = LOCAL_PILOT_OFFLINE_PURGE_FAILURE_STAGE.none,
): LocalPilotOfflinePurgeOrchestrationInput {
  activeRootForProvider.set(provider, root);
  return Object.freeze({
    deletionReceipt: DELETION_RECEIPT,
    purgeRequestId: PURGE_REQUEST_ID,
    purgedAt: PURGED_AT,
    migrations: MIGRATIONS,
    phase: LOCAL_PILOT_OFFLINE_PURGE_PHASE.primary,
    rootBinding: bindingFor(root),
    watermarkRoot: root,
    watermarkKey: KEY,
    watermarkUid: UID,
    watermarkGid: GID,
    maintenanceProvider: provider,
    maintenanceCoordinates: MAINTENANCE_COORDINATES,
    failureStage,
  });
}

function databaseRow(values: readonly unknown[]): Record<string, unknown> {
  return {
    purge_request_id: values[0],
    household_id: values[1],
    deletion_request_id: values[2],
    requested_by_member_id: values[3],
    stop_use_epoch: String(values[4]),
    purge_epoch: String(values[5]),
    watermark_sequence: String(values[6]),
    status: 'active_payload_purged',
    stopped_at: values[7],
    purged_at: values[8],
  };
}

function queryResult<R extends QueryResultRow>(command: string, rows: R[]): QueryResult<R> {
  return {
    command,
    rowCount: rows.length,
    oid: 0,
    fields: [],
    rows,
  };
}

function expectedDatabaseValues(): unknown[] {
  return [
    PURGE_REQUEST_ID,
    HOUSEHOLD_ID,
    DELETION_REQUEST_ID,
    HUSBAND_ID,
    1,
    1,
    2,
    STOPPED_AT,
    PURGED_AT,
  ];
}

function sameValues(left: unknown[], right: unknown[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function newWatermarkRoot(): Promise<string> {
  const canonicalTemporaryRoot = await realpath(tmpdir());
  const parent = await mkdtemp(join(canonicalTemporaryRoot, 'parenting-purge-orchestrator-'));
  temporaryParents.push(parent);
  await chmod(parent, 0o700);
  await mkdir(join(parent, 'data'), { mode: 0o700 });
  const root = join(parent, LOCAL_PILOT_OFFLINE_PURGE_WATERMARK_ROOT_BASENAME);
  await initializeLocalPilotOfflinePurgeWatermarkRoot(root, UID, GID);
  await publishLocalPilotOfflineColdArchive({
    archiveRoot: join(parent, 'cold-archive'),
    keyRoot: join(parent, 'cold-archive-key'),
    sourceVolumeReceiptSha256: '1'.repeat(64),
    createdAt: new Date(Date.now() - 1).toISOString(),
    plaintextArchive: ROOT_BINDING_PLAINTEXT,
    uid: UID,
    gid: GID,
  });
  const binding = await createLocalPilotPurgeRootBinding({
    sourceRoot: join(parent, 'data'),
    archiveRoot: join(parent, 'cold-archive'),
    archiveKeyRoot: join(parent, 'cold-archive-key'),
    watermarkRoot: root,
    quarantineRoot: join(parent, 'quarantine'),
    sourceUid: UID,
    sourceGid: GID,
    artifactUid: UID,
    artifactGid: GID,
    sourceVolumeReceiptSha256: '1'.repeat(64),
    stopEvidenceSha256: '2'.repeat(64),
    plaintextArchiveSha256: createHash('sha256').update(ROOT_BINDING_PLAINTEXT).digest('hex'),
  });
  rootBindings.set(root, binding);
  return root;
}

function bindingFor(root: string): LocalPilotPurgeRootBinding {
  const binding = rootBindings.get(root);
  if (binding === undefined) throw new Error('missing test root binding');
  return binding;
}

async function deletionOnlyWatermarkRoot(): Promise<string> {
  const root = await newWatermarkRoot();
  await publishLocalPilotOfflineDeletionWatermark(
    root,
    DELETION_INPUT,
    KEY,
    UID,
    GID,
    bindingFor(root),
  );
  return root;
}

async function replaceBoundArtifact(
  root: string,
  artifact: 'ciphertext' | 'manifest' | 'completion' | 'key',
): Promise<void> {
  const binding = bindingFor(root);
  const path =
    artifact === 'key'
      ? join(binding.roots.archiveKey.path, LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_KEY_BASENAME)
      : join(
          binding.roots.archive.path,
          artifact === 'ciphertext'
            ? LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_BASENAME
            : artifact === 'manifest'
              ? LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_MANIFEST_BASENAME
              : LOCAL_PILOT_OFFLINE_COLD_ARCHIVE_COMPLETION_BASENAME,
        );
  const exactBytes = await readFile(path);
  try {
    await unlink(path);
    await writeFile(path, exactBytes, { mode: 0o400, flag: 'wx' });
  } finally {
    exactBytes.fill(0);
  }
}

async function replacePrivateFile(path: string, value: object): Promise<void> {
  await chmod(path, 0o600);
  await writeFile(path, JSON.stringify(value));
  await chmod(path, 0o400);
}

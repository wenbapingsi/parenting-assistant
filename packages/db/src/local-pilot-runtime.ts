import {
  PgConversationExecutions,
  CONVERSATION_EXECUTION_CAPACITY,
} from './local-pilot-conversation-execution.js';
import { webPasskeyCommand } from './local-pilot-web-session-lock.js';
import { PgLocalPilotPrivateReviewRepository } from './local-pilot-private-review.js';
import { isIPv4 } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { inspect } from 'node:util';

import { Pool, type PoolClient, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';

import type {
  IsolatedPrincipalTransactionPort,
  PrincipalTransactionOptions,
  PrincipalTransactionScope,
  Queryable,
} from './index.js';
import { PgIsolatedPrincipalTransactionPort } from './index.js';
import {
  assertLocalPilotRuntimeContract,
  type LocalPilotDatabaseCoordinates,
  LocalPilotPrincipalTransactionPort,
} from './local-pilot-database.js';
import { ReportSourceBlobReader } from './report-source-reader.js';
import { ReportUploadIntake } from './report-upload-intake.js';
import { ReportUploadGateway } from './report-upload-transport.js';
import { UnixReportObjectWriter } from './report-object-socket.js';
import { PgLocalPilotAsq3ReportRepository } from './local-pilot-asq3-reports.js';
import { PgLocalPilotMemberGovernanceRepository } from './local-pilot-member-governance.js';
import { PgLocalPilotBookRepository } from './local-pilot-books.js';
import { PgLocalPilotChildGrowthJournalRepository } from './local-pilot-child-growth-journals.js';
import { PgLocalPilotChildProfileRepository } from './local-pilot-child-profiles.js';
import { PgLocalPilotHealthExamRepository } from './local-pilot-health-exams.js';
import { PgLocalPilotReviewWorkItemRepository } from './local-pilot-review-work-items.js';
import {
  type LocalPilotHouseholdDeletionResult,
  PgLocalPilotHouseholdDeletionRepository,
  type RequestLocalPilotHouseholdDeletionInput,
} from './local-pilot-deletion.js';
import {
  consumeLocalPilotLoginProof,
  type LocalPilotConsumedProofPrincipal,
  type LocalPilotLoginProofRecord,
} from './local-pilot-proofs.js';
import { NodeAes256GcmKeyringFieldProtector } from './node-field-protector.js';
import { PgLocalPilotToyRepository } from './local-pilot-toys.js';
import {
  LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
  type LocalPilotTurnReplyPolicy,
  PgLocalPilotTurnRepository,
} from './local-pilot-turns.js';
import type { MigrationClient, MigrationConnectionProvider } from './sql-migrations.js';

const BUNDLE_OPTION_KEYS = [
  'databaseUrl',
  'coordinates',
  'deployment',
  'fieldProtector',
  'replyPolicy',
] as const;
const COORDINATE_KEYS = ['issuerRole', 'maintenanceRole', 'runtimeRole', 'schemaName'] as const;
const DEPLOYMENT_KEYS = ['host', 'port', 'databaseName'] as const;
const DATABASE_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const ROLE_OR_SCHEMA_IDENTIFIER = /^[a-z][a-z0-9_]{0,62}$/u;
const DNS_HOST =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/u;
const DATABASE_URL_MAX_BYTES = 2_048;
const ONE_SHOT_RUNTIME_CONNECTION = new Error('Local pilot runtime connection is one-shot');
const ABORTED_RUNTIME_CONNECTION = new Error('Local pilot runtime connection was aborted');
const DISPOSED_RUNTIME_CONNECTION = new Error('Local pilot runtime connection was disposed');
const CONSTRUCTION_TOKEN = Object.freeze({});
const INSPECT_CUSTOM = inspect.custom;

export const LOCAL_PILOT_RUNTIME_APPLICATION_NAME =
  'parenting-assistant-local-pilot-runtime-v1' as const;

/** Every checkout is also explicitly error-released; `maxUses: 1` is defense in depth. */
export const LOCAL_PILOT_RUNTIME_POOL_SETTINGS = Object.freeze({
  max: 2,
  min: 0,
  maxUses: 1,
  maxLifetimeSeconds: 30,
  idleTimeoutMillis: 1_000,
  connectionTimeoutMillis: 2_000,
  statement_timeout: 7_000,
  query_timeout: 7_500,
  lock_timeout: 5_000,
  idle_in_transaction_session_timeout: 8_000,
  allowExitOnIdle: true,
  keepAlive: true,
  keepAliveInitialDelayMillis: 1_000,
  client_encoding: 'UTF8',
  ssl: false,
  sslnegotiation: 'postgres',
  application_name: LOCAL_PILOT_RUNTIME_APPLICATION_NAME,
  fallback_application_name: LOCAL_PILOT_RUNTIME_APPLICATION_NAME,
} as const satisfies Readonly<PoolConfig & { sslnegotiation: 'postgres' }>);

export type LocalPilotRuntimeDatabaseDeploymentCoordinates = Readonly<{
  host: string;
  port: number;
  databaseName: string;
}>;

export type CreateLocalPilotRuntimeDatabaseBundleOptions = Readonly<{
  /** Canonical direct-runtime URL loaded by the composition secret boundary. */
  databaseUrl: string;
  coordinates: LocalPilotDatabaseCoordinates;
  /** Code-owned deployment coordinates, never inferred from the secret URL. */
  deployment: LocalPilotRuntimeDatabaseDeploymentCoordinates;
  /** Ownership transfers to the returned bundle only after startup succeeds. */
  fieldProtector: NodeAes256GcmKeyringFieldProtector;
  reportSourceBlobReader?: ReportSourceBlobReader;
  reportSourceObjectWriter?: UnixReportObjectWriter;
  reportUploadGateway?: ReportUploadGateway;
  /** The application composition must first prove its exact code-owned policy brand. */
  replyPolicy: LocalPilotTurnReplyPolicy;
}>;

export class LocalPilotRuntimeDatabaseError extends Error {
  readonly code = 'LOCAL_PILOT_RUNTIME_DATABASE_FAILED';

  constructor() {
    super('Local pilot runtime database failed');
    this.name = 'LocalPilotRuntimeDatabaseError';
  }

  override toString(): string {
    return `${this.name}: ${this.code}`;
  }

  toJSON(): Readonly<{ name: string; code: string }> {
    return Object.freeze({ name: this.name, code: this.code });
  }

  [INSPECT_CUSTOM](): string {
    return `${this.name}: ${this.code}`;
  }
}

type RuntimeCore = {
  readonly conversationExecutions: PgConversationExecutions;
  pool: Pool | undefined;
  readonly pendingConnects: Set<Promise<PoolClient>>;
  readonly proofClients: Set<OneShotRuntimeClient>;
  detachTransactions: (() => void) | undefined;
  active: boolean;
};

type RuntimeBundleState = {
  readonly asq3Reports: PgLocalPilotAsq3ReportRepository;
  readonly books: PgLocalPilotBookRepository;
  readonly reportUploads?: ReportUploadIntake;
  readonly childGrowthJournals: PgLocalPilotChildGrowthJournalRepository;
  readonly childProfiles: PgLocalPilotChildProfileRepository;
  readonly healthExams: PgLocalPilotHealthExamRepository;
  readonly core: RuntimeCore;
  readonly deletions: PgLocalPilotHouseholdDeletionRepository;
  readonly provider: RuntimeProofConnectionProvider;
  readonly protector: NodeAes256GcmKeyringFieldProtector;
  readonly privateReview: PgLocalPilotPrivateReviewRepository;
  readonly memberGovernance: PgLocalPilotMemberGovernanceRepository;
  readonly reviewWorkItems: PgLocalPilotReviewWorkItemRepository;
  readonly toys: PgLocalPilotToyRepository;
  readonly turns: PgLocalPilotTurnRepository;
  disposePromise: Promise<void> | undefined;
};

const BUNDLE_STATES = new WeakMap<LocalPilotRuntimeDatabaseBundle, RuntimeBundleState>();

/**
 * Exact runtime database composition for the standalone local pilot.
 *
 * It exposes neither the Pool, a structural `{ connect }` provider nor a
 * principal transaction port. Proof redemption and private turns therefore
 * share the one attested direct-runtime Pool and its fixed one-shot policy.
 */
export class LocalPilotRuntimeDatabaseBundle {
  readonly #brand = true;

  constructor(token: typeof CONSTRUCTION_TOKEN) {
    if (token !== CONSTRUCTION_TOKEN) throw new LocalPilotRuntimeDatabaseError();
    Object.freeze(this);
  }

  get turns(): PgLocalPilotTurnRepository {
    return activeBundleState(this).turns;
  }

  get childProfiles(): PgLocalPilotChildProfileRepository {
    return activeBundleState(this).childProfiles;
  }

  get childGrowthJournals(): PgLocalPilotChildGrowthJournalRepository {
    return activeBundleState(this).childGrowthJournals;
  }

  get asq3Reports(): PgLocalPilotAsq3ReportRepository {
    return activeBundleState(this).asq3Reports;
  }

  get healthExams(): PgLocalPilotHealthExamRepository {
    return activeBundleState(this).healthExams;
  }

  get toys(): PgLocalPilotToyRepository {
    return activeBundleState(this).toys;
  }

  get books(): PgLocalPilotBookRepository {
    return activeBundleState(this).books;
  }

  get privateReview(): PgLocalPilotPrivateReviewRepository {
    return activeBundleState(this).privateReview;
  }

  get memberGovernance(): PgLocalPilotMemberGovernanceRepository {
    return activeBundleState(this).memberGovernance;
  }

  get reportUploads() {
    return activeBundleState(this).reportUploads;
  }

  get reviewWorkItems(): PgLocalPilotReviewWorkItemRepository {
    return activeBundleState(this).reviewWorkItems;
  }

  async checkReadiness(): Promise<void> {
    const state = activeBundleState(this);
    await runRuntimeQuery(state, 2_000, (client) => client.query('SELECT 1'));
  }

  async consumeWebRateLimit(
    digest: string,
    windowMs: number,
  ): Promise<{ current: number; ttl: number }> {
    const state = activeBundleState(this);
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/u.test(digest) || windowMs !== 60_000)
      throw new LocalPilotRuntimeDatabaseError();
    const schema = stateCoordinates(state).schemaName;
    const result = await runRuntimeQuery(state, 2_000, (client) =>
      client.query<{ current_count: number; ttl_ms: number }>(
        `SELECT current_count, ttl_ms FROM "${schema}".pa_web_rate_limit_consume($1::text,$2::integer)`,
        [digest, windowMs],
      ),
    );
    const usage = result.rows[0];
    if (result.rows.length !== 1 || !usage) throw new LocalPilotRuntimeDatabaseError();
    return { current: usage.current_count, ttl: usage.ttl_ms };
  }

  async webPasskey(action: string, args: Readonly<Record<string, unknown>>): Promise<unknown> {
    const state = activeBundleState(this);
    const schema = stateCoordinates(state).schemaName;
    const result = await runRuntimeQuery(state, 5_000, (client) =>
      client.query<{ result: unknown }>(webPasskeyCommand(schema, action), [
        action,
        JSON.stringify(args),
      ]),
    );
    return result.rows[0]?.result;
  }

  async requestHouseholdDeletion(
    input: RequestLocalPilotHouseholdDeletionInput,
    signal?: AbortSignal,
  ): Promise<LocalPilotHouseholdDeletionResult> {
    return await activeBundleState(this).deletions.requestHouseholdDeletion(input, signal);
  }

  async consumeLoginProof(
    record: LocalPilotLoginProofRecord,
    signal?: AbortSignal,
  ): Promise<LocalPilotConsumedProofPrincipal | undefined> {
    const state = activeBundleState(this);
    try {
      validSignal(signal);
      signal?.throwIfAborted();
      const result = await consumeLocalPilotLoginProof(
        state.provider,
        stateCoordinates(state),
        record,
        signal,
      );
      if (!state.core.active) throw new LocalPilotRuntimeDatabaseError();
      return result;
    } catch {
      throw new LocalPilotRuntimeDatabaseError();
    }
  }

  /**
   * Immediately rejects new work and clears owned derived PAF2 keys. Pool end
   * then waits for bounded in-flight work; concurrent calls share one outcome.
   */
  dispose(): Promise<void> {
    const state = BUNDLE_STATES.get(this);
    if (state === undefined) return Promise.reject(new LocalPilotRuntimeDatabaseError());
    if (state.disposePromise !== undefined) return state.disposePromise;
    state.core.active = false;
    state.core.detachTransactions?.();
    state.core.detachTransactions = undefined;
    state.protector.dispose();
    for (const client of [...state.core.proofClients]) {
      client.destroy(DISPOSED_RUNTIME_CONNECTION);
    }
    state.disposePromise = disposeRuntimeCore(state.core);
    return state.disposePromise;
  }

  static isRuntimeInstance(value: unknown): value is LocalPilotRuntimeDatabaseBundle {
    try {
      if (
        typeof value !== 'object' ||
        value === null ||
        Object.getPrototypeOf(value) !== LocalPilotRuntimeDatabaseBundle.prototype ||
        !(#brand in value) ||
        value.#brand !== true ||
        !Object.isFrozen(value)
      ) {
        return false;
      }
      const state = BUNDLE_STATES.get(value);
      return (
        state?.core.active === true &&
        state.disposePromise === undefined &&
        NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(state.protector)
      );
    } catch {
      return false;
    }
  }
}

/**
 * Constructs, attests and then seals the only runtime DB capability admitted
 * by the reviewed application composition. No environment or filesystem read
 * occurs here. On failure the caller still owns and must dispose `fieldProtector`.
 */
export async function createLocalPilotRuntimeDatabaseBundle(
  options: CreateLocalPilotRuntimeDatabaseBundleOptions,
  signal?: AbortSignal,
): Promise<LocalPilotRuntimeDatabaseBundle> {
  let core: RuntimeCore | undefined;
  try {
    validSignal(signal);
    signal?.throwIfAborted();
    const normalized = normalizeBundleOptions(options);
    const pool = new Pool(runtimePoolConfig(normalized));
    core = {
      conversationExecutions: new PgConversationExecutions(
        () =>
          new Pool({
            ...runtimePoolConfig(normalized),
            max: CONVERSATION_EXECUTION_CAPACITY,
            maxLifetimeSeconds: 0,
          }),
        normalized.coordinates,
      ),
      pool,
      pendingConnects: new Set(),
      proofClients: new Set(),
      detachTransactions: undefined,
      active: true,
    };
    const provider = new RuntimeProofConnectionProvider(core);
    await attestRuntimeStartup(provider, normalized.coordinates, signal);
    signal?.throwIfAborted();

    const isolatedTransactions = new ActiveRuntimePrincipalTransactionPort(
      core,
      new PgIsolatedPrincipalTransactionPort(pool),
    );
    core.detachTransactions = () => isolatedTransactions.detach();
    const transactions = new LocalPilotPrincipalTransactionPort(
      isolatedTransactions,
      normalized.coordinates,
    );
    const turns = new PgLocalPilotTurnRepository(
      {
        transactionPort: transactions,
        fieldProtector: normalized.fieldProtector,
        replyPolicy: bindReplyPolicy(normalized.replyPolicy),
      },
      core.conversationExecutions,
    );
    const childProfiles = new PgLocalPilotChildProfileRepository({
      transactionPort: transactions,
      fieldProtector: normalized.fieldProtector,
    });
    const childGrowthJournals = new PgLocalPilotChildGrowthJournalRepository({
      transactionPort: transactions,
      fieldProtector: normalized.fieldProtector,
    });
    const reportOptions = {
      transactionPort: transactions,
      fieldProtector: normalized.fieldProtector,
      ...(normalized.reportSourceBlobReader && {
        reportSourceBlobReader: normalized.reportSourceBlobReader,
      }),
      ...(normalized.reportSourceObjectWriter && {
        reportSourceObjectWriter: normalized.reportSourceObjectWriter,
      }),
    };
    const asq3Reports = new PgLocalPilotAsq3ReportRepository(reportOptions);
    const healthExams = new PgLocalPilotHealthExamRepository(reportOptions);
    const toys = new PgLocalPilotToyRepository({
      transactionPort: transactions,
      fieldProtector: normalized.fieldProtector,
    });
    const books = new PgLocalPilotBookRepository({
      transactionPort: transactions,
      fieldProtector: normalized.fieldProtector,
    });
    const reviewWorkItems = new PgLocalPilotReviewWorkItemRepository({
      transactionPort: transactions,
    });
    const deletions = new PgLocalPilotHouseholdDeletionRepository(transactions);
    const bundle = new LocalPilotRuntimeDatabaseBundle(CONSTRUCTION_TOKEN);
    BUNDLE_STATES.set(bundle, {
      asq3Reports,
      ...(normalized.reportUploadGateway &&
        normalized.reportSourceObjectWriter && {
          reportUploads: new ReportUploadIntake(
            transactions,
            normalized.fieldProtector,
            normalized.reportUploadGateway,
            normalized.reportSourceObjectWriter,
          ),
        }),
      books,
      childGrowthJournals,
      childProfiles,
      healthExams,
      core,
      deletions,
      provider,
      protector: normalized.fieldProtector,
      privateReview: new PgLocalPilotPrivateReviewRepository(
        transactions,
        normalized.fieldProtector,
      ),
      memberGovernance: new PgLocalPilotMemberGovernanceRepository(transactions),
      reviewWorkItems,
      toys,
      turns,
      disposePromise: undefined,
    });
    RUNTIME_COORDINATES.set(core, normalized.coordinates);
    return bundle;
  } catch {
    if (core !== undefined) {
      core.active = false;
      core.detachTransactions?.();
      core.detachTransactions = undefined;
      for (const client of [...core.proofClients]) client.destroy(ONE_SHOT_RUNTIME_CONNECTION);
      await closeFailedPool(core);
    }
    throw new LocalPilotRuntimeDatabaseError();
  }
}

const RUNTIME_COORDINATES = new WeakMap<RuntimeCore, LocalPilotDatabaseCoordinates>();

function stateCoordinates(state: RuntimeBundleState): LocalPilotDatabaseCoordinates {
  const coordinates = RUNTIME_COORDINATES.get(state.core);
  if (coordinates === undefined) throw new LocalPilotRuntimeDatabaseError();
  return coordinates;
}

class ActiveRuntimePrincipalTransactionPort implements IsolatedPrincipalTransactionPort {
  readonly connectionDisposition = 'destroy' as const;

  constructor(
    private readonly core: RuntimeCore,
    private transactions: PgIsolatedPrincipalTransactionPort | undefined,
  ) {}

  detach(): void {
    this.transactions = undefined;
  }

  async withPrincipalTransaction<T>(
    scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
    options: PrincipalTransactionOptions = {},
  ): Promise<T> {
    const transactions = this.transactions;
    if (!this.core.active || transactions === undefined) {
      throw new LocalPilotRuntimeDatabaseError();
    }
    options.signal?.throwIfAborted();
    return await transactions.withPrincipalTransaction(scope, operation, options);
  }
}

class RuntimeProofConnectionProvider implements MigrationConnectionProvider {
  constructor(private readonly core: RuntimeCore) {}

  async connect(): Promise<MigrationClient> {
    const pool = this.core.pool;
    if (!this.core.active || pool === undefined) throw new LocalPilotRuntimeDatabaseError();
    const connecting = pool.connect();
    this.core.pendingConnects.add(connecting);
    let client: PoolClient;
    try {
      client = await connecting;
    } catch {
      throw new LocalPilotRuntimeDatabaseError();
    } finally {
      this.core.pendingConnects.delete(connecting);
    }
    if (!this.core.active) {
      destroyPoolClient(client, DISPOSED_RUNTIME_CONNECTION);
      throw new LocalPilotRuntimeDatabaseError();
    }
    const wrapped = new OneShotRuntimeClient(client, () => {
      this.core.proofClients.delete(wrapped);
    });
    this.core.proofClients.add(wrapped);
    return wrapped;
  }
}

class OneShotRuntimeClient implements MigrationClient {
  #released = false;

  constructor(
    private readonly client: PoolClient,
    private readonly onRelease: () => void,
  ) {}

  get released(): boolean {
    return this.#released;
  }

  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    if (this.#released) return Promise.reject(new LocalPilotRuntimeDatabaseError());
    return this.client.query<R>(text, values as unknown[] | undefined);
  }

  release(error?: Error | boolean): void | Promise<void> {
    if (this.#released) throw new LocalPilotRuntimeDatabaseError();
    this.#released = true;
    this.onRelease();
    return this.client.release(error instanceof Error ? error : ONE_SHOT_RUNTIME_CONNECTION);
  }

  destroy(reason: Error): void {
    if (this.#released) return;
    try {
      const released = this.release(reason);
      if (released !== undefined) void released.catch(() => undefined);
    } catch {
      // The client has been marked unusable and the public boundary is fixed.
    }
  }
}

async function runRuntimeQuery<R extends QueryResultRow>(
  state: RuntimeBundleState,
  timeoutMs: number,
  operation: (client: OneShotRuntimeClient) => Promise<QueryResult<R>>,
): Promise<QueryResult<R>> {
  const deadline = AbortSignal.timeout(timeoutMs);
  let client: OneShotRuntimeClient | undefined;
  try {
    client = await connectRuntimeClient(state.provider, deadline);
    const result = await raceRuntimeOperation(operation(client), deadline, () => {
      client?.destroy(ABORTED_RUNTIME_CONNECTION);
    });
    if (!state.core.active) throw new LocalPilotRuntimeDatabaseError();
    return result;
  } catch {
    throw new LocalPilotRuntimeDatabaseError();
  } finally {
    client?.destroy(ONE_SHOT_RUNTIME_CONNECTION);
  }
}

async function attestRuntimeStartup(
  provider: RuntimeProofConnectionProvider,
  coordinates: LocalPilotDatabaseCoordinates,
  signal?: AbortSignal,
): Promise<void> {
  let client: OneShotRuntimeClient | undefined;
  let failure: unknown;
  try {
    client = await connectRuntimeClient(provider, signal);
    await raceRuntimeOperation(assertLocalPilotRuntimeContract(client, coordinates), signal, () => {
      client?.destroy(ABORTED_RUNTIME_CONNECTION);
    });
    signal?.throwIfAborted();
    const settings = await raceRuntimeOperation(
      client.query<{ settings_ok: boolean }>(
        `SELECT pg_catalog.current_setting('application_name') = $1
                AND pg_catalog.current_setting('search_path') = pg_catalog.quote_ident($2)
                AND pg_catalog.current_setting('statement_timeout') = '7s'
                AND pg_catalog.current_setting('lock_timeout') = '5s'
                AND pg_catalog.current_setting('idle_in_transaction_session_timeout') = '8s'
                AND pg_catalog.current_setting('client_encoding') = 'UTF8'
                AND NOT EXISTS (
                  SELECT 1
                  FROM pg_catalog.pg_stat_ssl AS transport
                  WHERE transport.pid = pg_catalog.pg_backend_pid()
                    AND transport.ssl
                )
                AS settings_ok`,
        [LOCAL_PILOT_RUNTIME_APPLICATION_NAME, coordinates.schemaName],
      ),
      signal,
      () => client?.destroy(ABORTED_RUNTIME_CONNECTION),
    );
    if (settings.rows.length !== 1 || settings.rows[0]?.settings_ok !== true) {
      throw new LocalPilotRuntimeDatabaseError();
    }
  } catch (error) {
    failure = error;
  }
  if (client !== undefined && !client.released) {
    try {
      await client.release(
        failure === undefined ? ONE_SHOT_RUNTIME_CONNECTION : connectionFailure(failure),
      );
    } catch {
      failure = new LocalPilotRuntimeDatabaseError();
    }
  }
  if (failure !== undefined) throw new LocalPilotRuntimeDatabaseError();
}

async function connectRuntimeClient(
  provider: RuntimeProofConnectionProvider,
  signal?: AbortSignal,
): Promise<OneShotRuntimeClient> {
  const connecting = provider.connect() as Promise<OneShotRuntimeClient>;
  return await raceRuntimeOperation(connecting, signal, () => {
    void connecting.then(
      (lateClient) => lateClient.destroy(ABORTED_RUNTIME_CONNECTION),
      () => undefined,
    );
  });
}

function raceRuntimeOperation<T>(
  operation: Promise<T>,
  signal: AbortSignal | undefined,
  onAbort: () => void,
): Promise<T> {
  if (signal === undefined) return operation;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (): void => signal.removeEventListener('abort', abort);
    const abort = (): void => {
      if (settled) return;
      settled = true;
      finish();
      onAbort();
      reject(ABORTED_RUNTIME_CONNECTION);
    };
    signal.addEventListener('abort', abort, { once: true });
    operation.then(
      (value) => {
        if (settled) return;
        settled = true;
        finish();
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        finish();
        reject(connectionFailure(error));
      },
    );
    if (signal.aborted) abort();
  });
}

async function disposeRuntimeCore(core: RuntimeCore): Promise<void> {
  const pool = core.pool;
  if (pool === undefined) return;
  try {
    const pending = [...core.pendingConnects];
    const ending = Promise.all([pool.end(), core.conversationExecutions.close()]);
    await Promise.all([ending, Promise.allSettled(pending)]);
  } catch {
    throw new LocalPilotRuntimeDatabaseError();
  } finally {
    core.pendingConnects.clear();
    core.proofClients.clear();
    core.pool = undefined;
  }
}

async function closeFailedPool(core: RuntimeCore): Promise<void> {
  const pool = core.pool;
  if (pool === undefined) return;
  try {
    const pending = [...core.pendingConnects];
    const ending = Promise.all([pool.end(), core.conversationExecutions.close()]);
    await Promise.allSettled([ending, ...pending]);
  } catch {
    // Construction already fails with one redacted runtime error.
  } finally {
    core.pendingConnects.clear();
    core.proofClients.clear();
    core.pool = undefined;
  }
}

function destroyPoolClient(client: PoolClient, reason: Error): void {
  try {
    client.release(reason);
  } catch {
    // The client is never handed to application code after this point.
  }
}

type NormalizedBundleOptions = Readonly<{
  databaseUrl: string;
  coordinates: LocalPilotDatabaseCoordinates;
  deployment: LocalPilotRuntimeDatabaseDeploymentCoordinates;
  fieldProtector: NodeAes256GcmKeyringFieldProtector;
  reportSourceBlobReader?: ReportSourceBlobReader;
  reportSourceObjectWriter?: UnixReportObjectWriter;
  reportUploadGateway?: ReportUploadGateway;
  replyPolicy: LocalPilotTurnReplyPolicy;
}>;

function normalizeBundleOptions(options: unknown): NormalizedBundleOptions {
  const objectOptions = (
    ['reportSourceBlobReader', 'reportSourceObjectWriter', 'reportUploadGateway'] as const
  ).filter((key) => typeof options === 'object' && options !== null && Object.hasOwn(options, key));
  const candidate = exactDataRecord(options, [...BUNDLE_OPTION_KEYS, ...objectOptions]);
  const hasReader = objectOptions.includes('reportSourceBlobReader');
  const hasWriter = objectOptions.includes('reportSourceObjectWriter');
  const readerValue = hasReader ? candidate['reportSourceBlobReader'] : undefined;
  const writerValue = hasWriter ? candidate['reportSourceObjectWriter'] : undefined;
  const reader = ReportSourceBlobReader.isInstance(readerValue) ? readerValue : undefined;
  const writer = UnixReportObjectWriter.isInstance(writerValue) ? writerValue : undefined;
  if ((hasReader && !reader) || (hasWriter && (!writer || !reader))) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  const gateway = candidate['reportUploadGateway'];
  if (
    objectOptions.includes('reportUploadGateway') &&
    (!ReportUploadGateway.isInstance(gateway) ||
      !writer ||
      gateway.namespaceId !== writer.binding.namespaceId ||
      gateway.backendId === writer.binding.backendId)
  )
    throw new LocalPilotRuntimeDatabaseError();
  const coordinates = normalizeCoordinates(candidate['coordinates']);
  const deployment = normalizeDeployment(candidate['deployment']);
  const databaseUrl = normalizeRuntimeDatabaseUrl(
    candidate['databaseUrl'],
    coordinates.runtimeRole,
    deployment,
  );
  const fieldProtector = candidate['fieldProtector'];
  if (!NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(fieldProtector)) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  const replyPolicyCandidate = candidate['replyPolicy'];
  if (
    typeof replyPolicyCandidate !== 'object' ||
    replyPolicyCandidate === null ||
    !Object.isFrozen(replyPolicyCandidate)
  ) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  const replyPolicy = replyPolicyCandidate as Partial<LocalPilotTurnReplyPolicy>;
  if (
    replyPolicy.purpose !== LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE ||
    typeof replyPolicy.evaluate !== 'function'
  ) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  return Object.freeze({
    databaseUrl,
    coordinates,
    deployment,
    fieldProtector,
    ...(reader && { reportSourceBlobReader: reader }),
    ...(writer && { reportSourceObjectWriter: writer }),
    ...(ReportUploadGateway.isInstance(gateway) && { reportUploadGateway: gateway }),
    replyPolicy: replyPolicy as LocalPilotTurnReplyPolicy,
  });
}

function normalizeCoordinates(value: unknown): LocalPilotDatabaseCoordinates {
  const candidate = exactDataRecord(value, COORDINATE_KEYS);
  const issuerRole = candidate['issuerRole'];
  const maintenanceRole = candidate['maintenanceRole'];
  const runtimeRole = candidate['runtimeRole'];
  const schemaName = candidate['schemaName'];
  if (
    typeof issuerRole !== 'string' ||
    typeof maintenanceRole !== 'string' ||
    typeof runtimeRole !== 'string' ||
    typeof schemaName !== 'string' ||
    !ROLE_OR_SCHEMA_IDENTIFIER.test(issuerRole) ||
    !ROLE_OR_SCHEMA_IDENTIFIER.test(maintenanceRole) ||
    !ROLE_OR_SCHEMA_IDENTIFIER.test(runtimeRole) ||
    !ROLE_OR_SCHEMA_IDENTIFIER.test(schemaName) ||
    new Set([issuerRole, maintenanceRole, runtimeRole]).size !== 3 ||
    issuerRole === 'public' ||
    maintenanceRole === 'public' ||
    runtimeRole === 'public' ||
    schemaName === 'public' ||
    schemaName === 'information_schema' ||
    issuerRole.startsWith('pg_') ||
    maintenanceRole.startsWith('pg_') ||
    runtimeRole.startsWith('pg_') ||
    schemaName.startsWith('pg_')
  ) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  return Object.freeze({ issuerRole, maintenanceRole, runtimeRole, schemaName });
}

function normalizeDeployment(value: unknown): LocalPilotRuntimeDatabaseDeploymentCoordinates {
  const candidate = exactDataRecord(value, DEPLOYMENT_KEYS);
  const host = candidate['host'];
  const port = candidate['port'];
  const databaseName = candidate['databaseName'];
  if (
    typeof host !== 'string' ||
    !DNS_HOST.test(host) ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    typeof port !== 'number' ||
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65_535 ||
    typeof databaseName !== 'string' ||
    !DATABASE_IDENTIFIER.test(databaseName)
  ) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  return Object.freeze({ host, port, databaseName });
}

function normalizeRuntimeDatabaseUrl(
  value: unknown,
  runtimeRole: string,
  deployment: LocalPilotRuntimeDatabaseDeploymentCoordinates,
): string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.trim() !== value ||
    Buffer.byteLength(value, 'utf8') > DATABASE_URL_MAX_BYTES ||
    [...value].some((character) => {
      const point = character.codePointAt(0);
      return point !== undefined && (point <= 31 || point === 127);
    })
  ) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new LocalPilotRuntimeDatabaseError();
  }
  let decodedPassword: string;
  try {
    decodedPassword = decodeURIComponent(parsed.password);
  } catch {
    throw new LocalPilotRuntimeDatabaseError();
  }
  if (
    parsed.protocol !== 'postgresql:' ||
    parsed.href !== value ||
    parsed.username !== runtimeRole ||
    parsed.username !== encodeURIComponent(runtimeRole) ||
    parsed.password.length < 1 ||
    decodedPassword.length < 1 ||
    [...decodedPassword].some((character) => {
      const point = character.codePointAt(0);
      return point !== undefined && (point <= 31 || point === 127);
    }) ||
    parsed.hostname !== deployment.host ||
    parsed.port !== String(deployment.port) ||
    parsed.pathname !== `/${deployment.databaseName}` ||
    parsed.hash !== '' ||
    parsed.host.includes(',') ||
    parsed.hostname.includes(':')
  ) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  return value;
}

// Callers attest the runtime identity and coordinates separately. Give pg explicit
// transport options: connection-string SSL switches would otherwise override them.
export function buildPilotDatabaseConnectionOptions(
  databaseUrl: string,
  expectedHost: string,
): Pick<PoolConfig, 'connectionString' | 'ssl'> {
  const url = URL.parse(databaseUrl);
  if (
    !url ||
    url.protocol !== 'postgresql:' ||
    url.hostname !== expectedHost ||
    databaseUrl.includes('#')
  ) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  if (url.search === '?sslmode=verify-full') {
    url.search = '';
    return {
      connectionString: url.href,
      ssl: {
        rejectUnauthorized: true,
        checkServerIdentity: (_name, certificate) => checkServerIdentity(expectedHost, certificate),
      },
    };
  }
  if (databaseUrl.includes('?') || !isIPv4(expectedHost) || !expectedHost.startsWith('127.')) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  return { connectionString: databaseUrl, ssl: false };
}

function runtimePoolConfig(options: NormalizedBundleOptions): PoolConfig {
  return {
    ...LOCAL_PILOT_RUNTIME_POOL_SETTINGS,
    ...buildPilotDatabaseConnectionOptions(options.databaseUrl, options.deployment.host),
    options: `-c search_path=${options.coordinates.schemaName}`,
  };
}

function bindReplyPolicy(policy: LocalPilotTurnReplyPolicy): LocalPilotTurnReplyPolicy {
  return Object.freeze({
    purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
    evaluate: (input: Parameters<LocalPilotTurnReplyPolicy['evaluate']>[0]) =>
      policy.evaluate(input),
  });
}

function activeBundleState(bundle: LocalPilotRuntimeDatabaseBundle): RuntimeBundleState {
  const state = BUNDLE_STATES.get(bundle);
  if (
    state === undefined ||
    !state.core.active ||
    state.disposePromise !== undefined ||
    !NodeAes256GcmKeyringFieldProtector.isRuntimeInstance(state.protector)
  ) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  return state;
}

function exactDataRecord<const Keys extends readonly string[]>(
  value: unknown,
  keys: Keys,
): Record<Keys[number], unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  const actual = Reflect.ownKeys(value);
  if (
    (prototype !== Object.prototype && prototype !== null) ||
    actual.length !== keys.length ||
    actual.some(
      (key) =>
        typeof key !== 'string' ||
        !keys.includes(key) ||
        !Object.hasOwn(Object.getOwnPropertyDescriptor(value, key) ?? {}, 'value'),
    )
  ) {
    throw new LocalPilotRuntimeDatabaseError();
  }
  return value as Record<Keys[number], unknown>;
}

function validSignal(signal: AbortSignal | undefined): void {
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new LocalPilotRuntimeDatabaseError();
  }
}

function connectionFailure(error: unknown): Error {
  return error instanceof Error ? error : new LocalPilotRuntimeDatabaseError();
}

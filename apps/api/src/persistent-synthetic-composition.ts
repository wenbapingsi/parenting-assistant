import type { FastifyInstance } from 'fastify';

import {
  MockChannelAdapter,
  type ChannelAdapter,
  type MockChannelAdapterOptions,
} from '@parenting-assistant/channels';
import {
  assertPersistentSyntheticConfiguration,
  loadConfig,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import {
  PgChannelWebhookSecurityEventRecorder,
  PgTextWebhookIngress,
  PgTransactionPort,
  createPool,
  fieldProtectorFromBase64Url,
  type ChannelWebhookSecurityEventRecorder,
  type FieldProtectionContext,
  type FieldProtector,
  type TransactionPort,
} from '@parenting-assistant/db';
import {
  PERSISTENT_SYNTHETIC_MARKER,
  PERSISTENT_SYNTHETIC_PROFILE,
} from '@parenting-assistant/testkit';

import {
  buildApp,
  type BuildAppOptions,
  type RuntimeDependencyCheck,
  type TextWebhookIngressPort,
} from './app.js';

export const PERSISTENT_SYNTHETIC_API_HOST = '127.0.0.1' as const;

const PERSISTENT_SYNTHETIC_CANARY_CONTEXT: FieldProtectionContext = Object.freeze({
  purpose: PERSISTENT_SYNTHETIC_MARKER.canaryPurpose,
  householdId: PERSISTENT_SYNTHETIC_PROFILE.householdId,
  recordId: PERSISTENT_SYNTHETIC_PROFILE.householdId,
  fieldName: PERSISTENT_SYNTHETIC_MARKER.canaryFieldName,
});

export type PersistentSyntheticCompositionErrorCode =
  'PERSISTENT_SYNTHETIC_DATABASE_NOT_ISOLATED' | 'PERSISTENT_SYNTHETIC_CLOSE_FAILED';

export class PersistentSyntheticCompositionError extends Error {
  constructor(readonly code: PersistentSyntheticCompositionErrorCode) {
    super(code);
    this.name = 'PersistentSyntheticCompositionError';
  }
}

export interface PersistentSyntheticDatabaseResource {
  readonly transactions: TransactionPort;
  readonly query: (
    text: string,
    values?: readonly unknown[],
  ) => Promise<Readonly<{ rows: readonly Readonly<Record<string, unknown>>[] }>>;
  readonly close: () => Promise<void>;
}

export interface PersistentSyntheticCompositionFactories {
  createDatabase(connectionString: string): PersistentSyntheticDatabaseResource;
  createFieldProtector(encodedKey: string): FieldProtector;
  createAdapter(options: MockChannelAdapterOptions): ChannelAdapter;
  createIngress(
    options: Readonly<{
      transactionPort: TransactionPort;
      fieldProtector: FieldProtector;
    }>,
  ): TextWebhookIngressPort;
  createSecurityRecorder(transactionPort: TransactionPort): ChannelWebhookSecurityEventRecorder;
  buildApplication(options: BuildAppOptions): Promise<FastifyInstance>;
}

export type CreatePersistentSyntheticApiOptions = Readonly<{
  config?: RuntimeConfig;
  factories?: Partial<PersistentSyntheticCompositionFactories>;
}>;

export type PersistentSyntheticApiComposition = Readonly<{
  app: FastifyInstance;
  host: typeof PERSISTENT_SYNTHETIC_API_HOST;
  port: number;
  allowedHost: string;
  close(): Promise<void>;
}>;

const defaultFactories: PersistentSyntheticCompositionFactories = Object.freeze({
  createDatabase(connectionString: string) {
    const pool = createPool(connectionString);
    return Object.freeze({
      transactions: new PgTransactionPort(pool),
      async query(text: string, values?: readonly unknown[]) {
        const result = await pool.query(text, values === undefined ? undefined : [...values]);
        return Object.freeze({ rows: result.rows });
      },
      async close() {
        await pool.end();
      },
    });
  },
  createFieldProtector: fieldProtectorFromBase64Url,
  createAdapter: (options: MockChannelAdapterOptions) => new MockChannelAdapter(options),
  createIngress: (
    options: Readonly<{
      transactionPort: TransactionPort;
      fieldProtector: FieldProtector;
    }>,
  ) =>
    new PgTextWebhookIngress({
      transactionPort: options.transactionPort,
      fieldProtector: options.fieldProtector,
    }),
  createSecurityRecorder: (transactionPort: TransactionPort): ChannelWebhookSecurityEventRecorder =>
    new PgChannelWebhookSecurityEventRecorder({ transactionPort }),
  buildApplication: buildApp,
});

/**
 * Builds the loopback-only PostgreSQL acceptance API.
 *
 * The configuration gate executes before any resource factory. The database
 * marker, field-key canary, and exclusive synthetic household are then verified
 * before the channel adapter or Fastify are created. Migrations and seed data
 * remain an explicit harness responsibility. Redis belongs to asynchronous
 * workers and is deliberately absent from the webhook acknowledgement path.
 */
export async function createPersistentSyntheticApiComposition(
  options: CreatePersistentSyntheticApiOptions = {},
): Promise<PersistentSyntheticApiComposition> {
  const config = options.config ?? loadConfig();
  assertPersistentSyntheticConfiguration(config);

  const databaseUrl = requiredConfiguredValue(config.DATABASE_URL);
  const fieldEncryptionKey = requiredConfiguredValue(config.FIELD_ENCRYPTION_KEY);
  const factories = Object.freeze({ ...defaultFactories, ...options.factories });
  let database: PersistentSyntheticDatabaseResource | undefined;
  let app: FastifyInstance | undefined;
  let closeResources: (() => Promise<void>) | undefined;

  try {
    database = factories.createDatabase(databaseUrl);
    const fieldProtector = factories.createFieldProtector(fieldEncryptionKey);
    await assertIsolatedPersistentSyntheticDatabase(database, fieldProtector);

    const adapter = factories.createAdapter({
      secret: config.MOCK_CHANNEL_SECRET,
      accountId: PERSISTENT_SYNTHETIC_PROFILE.accountId,
      adapterId: PERSISTENT_SYNTHETIC_PROFILE.adapterId,
      channel: PERSISTENT_SYNTHETIC_PROFILE.channel,
    });
    const ingress = factories.createIngress({
      transactionPort: database.transactions,
      fieldProtector,
    });
    const securityRecorder = factories.createSecurityRecorder(database.transactions);
    const checks = runtimeChecks(database, fieldProtector);
    const allowedHost = `${PERSISTENT_SYNTHETIC_API_HOST}:${config.PORT}`;
    const closeCreatedResources = resourceCloser(database);
    closeResources = closeCreatedResources;
    app = await factories.buildApplication({
      config,
      allowedHost,
      webhook: {
        adapter,
        ingress,
        durability: 'postgresql',
        securityRecorder,
        securityEventDurability: 'postgresql',
      },
      runtimeDependencies: checks,
    });

    app.addHook('onClose', async () => closeCreatedResources());
    const activeApp = app;
    return Object.freeze({
      app: activeApp,
      host: PERSISTENT_SYNTHETIC_API_HOST,
      port: config.PORT,
      allowedHost,
      close: async () => activeApp.close(),
    });
  } catch (error) {
    await closeAfterFailedStartup(app, closeResources, database);
    throw error;
  }
}

async function assertIsolatedPersistentSyntheticDatabase(
  database: PersistentSyntheticDatabaseResource,
  fieldProtector: FieldProtector,
): Promise<void> {
  try {
    const marker = await database.query(
      `SELECT profile_version, household_id::text AS household_id, canary_ciphertext
       FROM persistent_synthetic_runtime_marker
       WHERE id = $1`,
      [PERSISTENT_SYNTHETIC_MARKER.id],
    );
    const households = await database.query(
      `SELECT count(*)::text AS total,
              count(*) FILTER (WHERE id <> $1)::text AS foreign_total
       FROM households`,
      [PERSISTENT_SYNTHETIC_PROFILE.householdId],
    );
    const markerRow = marker.rows[0];
    const householdRow = households.rows[0];
    const canaryCiphertext = markerRow?.['canary_ciphertext'];
    if (
      marker.rows.length !== 1 ||
      markerRow?.['profile_version'] !== PERSISTENT_SYNTHETIC_MARKER.profileVersion ||
      markerRow['household_id'] !== PERSISTENT_SYNTHETIC_PROFILE.householdId ||
      households.rows.length !== 1 ||
      householdRow?.['total'] !== '1' ||
      householdRow['foreign_total'] !== '0' ||
      !(canaryCiphertext instanceof Uint8Array)
    ) {
      throw new PersistentSyntheticCompositionError('PERSISTENT_SYNTHETIC_DATABASE_NOT_ISOLATED');
    }
    const canary = await fieldProtector.revealString(
      canaryCiphertext,
      PERSISTENT_SYNTHETIC_CANARY_CONTEXT,
    );
    if (canary !== PERSISTENT_SYNTHETIC_MARKER.canary) {
      throw new PersistentSyntheticCompositionError('PERSISTENT_SYNTHETIC_DATABASE_NOT_ISOLATED');
    }
  } catch (error) {
    if (error instanceof PersistentSyntheticCompositionError) throw error;
    throw new PersistentSyntheticCompositionError('PERSISTENT_SYNTHETIC_DATABASE_NOT_ISOLATED');
  }
}

function runtimeChecks(
  database: PersistentSyntheticDatabaseResource,
  fieldProtector: FieldProtector,
): Readonly<{
  database: RuntimeDependencyCheck;
  fieldProtection: RuntimeDependencyCheck;
}> {
  return Object.freeze({
    database: async (signal) => {
      if (signal.aborted) return false;
      const households = await database.query(
        `SELECT count(*)::text AS total,
                count(*) FILTER (WHERE id <> $1)::text AS foreign_total
         FROM households`,
        [PERSISTENT_SYNTHETIC_PROFILE.householdId],
      );
      return (
        !signal.aborted &&
        households.rows.length === 1 &&
        households.rows[0]?.['total'] === '1' &&
        households.rows[0]['foreign_total'] === '0'
      );
    },
    fieldProtection: async (signal) => {
      if (signal.aborted) return false;
      const marker = await database.query(
        `SELECT profile_version, household_id::text AS household_id, canary_ciphertext
         FROM persistent_synthetic_runtime_marker
         WHERE id = $1`,
        [PERSISTENT_SYNTHETIC_MARKER.id],
      );
      const markerRow = marker.rows[0];
      const canaryCiphertext = markerRow?.['canary_ciphertext'];
      if (
        signal.aborted ||
        marker.rows.length !== 1 ||
        markerRow?.['profile_version'] !== PERSISTENT_SYNTHETIC_MARKER.profileVersion ||
        markerRow['household_id'] !== PERSISTENT_SYNTHETIC_PROFILE.householdId ||
        !(canaryCiphertext instanceof Uint8Array)
      ) {
        return false;
      }
      const canary = await fieldProtector.revealString(
        canaryCiphertext,
        PERSISTENT_SYNTHETIC_CANARY_CONTEXT,
      );
      return !signal.aborted && canary === PERSISTENT_SYNTHETIC_MARKER.canary;
    },
  });
}

function resourceCloser(database: PersistentSyntheticDatabaseResource): () => Promise<void> {
  let closePromise: Promise<void> | undefined;
  return async () => {
    closePromise ??= Promise.allSettled([database.close()]).then((results) => {
      if (results.some((result) => result.status === 'rejected')) {
        throw new PersistentSyntheticCompositionError('PERSISTENT_SYNTHETIC_CLOSE_FAILED');
      }
    });
    await closePromise;
  };
}

async function closeAfterFailedStartup(
  app: FastifyInstance | undefined,
  closeResources: (() => Promise<void>) | undefined,
  database: PersistentSyntheticDatabaseResource | undefined,
): Promise<void> {
  const resources: Promise<unknown>[] = [];
  if (app !== undefined) resources.push(app.close());
  if (closeResources !== undefined) {
    resources.push(closeResources());
  } else {
    if (database !== undefined) resources.push(database.close());
  }
  await Promise.allSettled(resources);
}

function requiredConfiguredValue(value: string | undefined): string {
  if (value === undefined) {
    // The typed configuration assertion above owns this condition. Keep this
    // fallback fixed in case its contract is changed without this composition.
    throw new Error('PERSISTENT_SYNTHETIC_CONFIGURATION_INVARIANT_FAILED');
  }
  return value;
}

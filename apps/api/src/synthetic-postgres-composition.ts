import type { FastifyInstance } from 'fastify';

import {
  MockChannelAdapter,
  type ChannelAdapter,
  type MockChannelAdapterOptions,
} from '@parenting-assistant/channels';
import type { RuntimeConfig } from '@parenting-assistant/config';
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
  buildApp,
  type BuildAppOptions,
  type RuntimeDependencyCheck,
  type TextWebhookIngressPort,
} from './app.js';

export interface SyntheticPostgresDatabaseResource {
  readonly transactions: TransactionPort;
  readonly query: (
    text: string,
    values?: readonly unknown[],
  ) => Promise<Readonly<{ rows: readonly Readonly<Record<string, unknown>>[] }>>;
  readonly close: () => Promise<void>;
}

export interface SyntheticPostgresCompositionFactories {
  createDatabase(connectionString: string): SyntheticPostgresDatabaseResource;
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

type SyntheticProfile = Readonly<{
  householdId: string;
  channel: 'mock';
  adapterId: string;
  accountId: string;
}>;

type SyntheticMarker = Readonly<{
  id: string;
  profileVersion: string;
  canary: string;
  canaryPurpose: string;
  canaryFieldName: string;
}>;

export type SyntheticPostgresCompositionDescriptor = Readonly<{
  assertConfiguration(config: RuntimeConfig): void;
  profile: SyntheticProfile;
  marker: SyntheticMarker;
  markerTable: 'persistent_synthetic_runtime_marker' | 'local_durable_synthetic_marker';
  bindHost: '127.0.0.1' | '0.0.0.0';
  allowedHost: string;
  databaseError(): Error;
  closeError(): Error;
  invariantError(): Error;
}>;

export type SyntheticPostgresApiComposition = Readonly<{
  app: FastifyInstance;
  host: '127.0.0.1' | '0.0.0.0';
  port: number;
  allowedHost: string;
  close(): Promise<void>;
}>;

const defaultFactories: SyntheticPostgresCompositionFactories = Object.freeze({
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

/** Shared implementation for the two explicit synthetic PostgreSQL profiles. */
export async function createSyntheticPostgresApiComposition(
  input: Readonly<{
    config: RuntimeConfig;
    descriptor: SyntheticPostgresCompositionDescriptor;
    factories?: Partial<SyntheticPostgresCompositionFactories>;
  }>,
): Promise<SyntheticPostgresApiComposition> {
  input.descriptor.assertConfiguration(input.config);
  const databaseUrl = requiredConfiguredValue(input.config.DATABASE_URL, input.descriptor);
  const fieldEncryptionKey = requiredConfiguredValue(
    input.config.FIELD_ENCRYPTION_KEY,
    input.descriptor,
  );
  const factories = Object.freeze({ ...defaultFactories, ...input.factories });
  let database: SyntheticPostgresDatabaseResource | undefined;
  let app: FastifyInstance | undefined;
  let closeResources: (() => Promise<void>) | undefined;

  try {
    database = factories.createDatabase(databaseUrl);
    const fieldProtector = factories.createFieldProtector(fieldEncryptionKey);
    await assertIsolatedSyntheticDatabase(database, fieldProtector, input.descriptor);

    const adapter = factories.createAdapter({
      secret: input.config.MOCK_CHANNEL_SECRET,
      accountId: input.descriptor.profile.accountId,
      adapterId: input.descriptor.profile.adapterId,
      channel: input.descriptor.profile.channel,
    });
    const ingress = factories.createIngress({
      transactionPort: database.transactions,
      fieldProtector,
    });
    const securityRecorder = factories.createSecurityRecorder(database.transactions);
    const checks = runtimeChecks(database, fieldProtector, input.descriptor);
    const closeCreatedResources = resourceCloser(database, input.descriptor);
    closeResources = closeCreatedResources;
    app = await factories.buildApplication({
      config: input.config,
      allowedHost: input.descriptor.allowedHost,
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
      host: input.descriptor.bindHost,
      port: input.config.PORT,
      allowedHost: input.descriptor.allowedHost,
      close: async () => activeApp.close(),
    });
  } catch (error) {
    await closeAfterFailedStartup(app, closeResources, database);
    throw error;
  }
}

async function assertIsolatedSyntheticDatabase(
  database: SyntheticPostgresDatabaseResource,
  fieldProtector: FieldProtector,
  descriptor: SyntheticPostgresCompositionDescriptor,
): Promise<void> {
  try {
    const marker = await database.query(
      `SELECT profile_version, household_id::text AS household_id, canary_ciphertext
       FROM ${descriptor.markerTable}
       WHERE id = $1`,
      [descriptor.marker.id],
    );
    const households = await database.query(
      `SELECT count(*)::text AS total,
              count(*) FILTER (WHERE id <> $1)::text AS foreign_total
       FROM households`,
      [descriptor.profile.householdId],
    );
    const markerRow = marker.rows[0];
    const householdRow = households.rows[0];
    const canaryCiphertext = markerRow?.['canary_ciphertext'];
    if (
      marker.rows.length !== 1 ||
      markerRow?.['profile_version'] !== descriptor.marker.profileVersion ||
      markerRow['household_id'] !== descriptor.profile.householdId ||
      households.rows.length !== 1 ||
      householdRow?.['total'] !== '1' ||
      householdRow['foreign_total'] !== '0' ||
      !(canaryCiphertext instanceof Uint8Array)
    ) {
      throw descriptor.databaseError();
    }
    const canary = await fieldProtector.revealString(canaryCiphertext, canaryContext(descriptor));
    if (canary !== descriptor.marker.canary) throw descriptor.databaseError();
  } catch {
    throw descriptor.databaseError();
  }
}

function runtimeChecks(
  database: SyntheticPostgresDatabaseResource,
  fieldProtector: FieldProtector,
  descriptor: SyntheticPostgresCompositionDescriptor,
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
        [descriptor.profile.householdId],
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
         FROM ${descriptor.markerTable}
         WHERE id = $1`,
        [descriptor.marker.id],
      );
      const markerRow = marker.rows[0];
      const canaryCiphertext = markerRow?.['canary_ciphertext'];
      if (
        signal.aborted ||
        marker.rows.length !== 1 ||
        markerRow?.['profile_version'] !== descriptor.marker.profileVersion ||
        markerRow['household_id'] !== descriptor.profile.householdId ||
        !(canaryCiphertext instanceof Uint8Array)
      ) {
        return false;
      }
      const canary = await fieldProtector.revealString(canaryCiphertext, canaryContext(descriptor));
      return !signal.aborted && canary === descriptor.marker.canary;
    },
  });
}

function canaryContext(descriptor: SyntheticPostgresCompositionDescriptor): FieldProtectionContext {
  return {
    purpose: descriptor.marker.canaryPurpose,
    householdId: descriptor.profile.householdId,
    recordId: descriptor.profile.householdId,
    fieldName: descriptor.marker.canaryFieldName,
  };
}

function resourceCloser(
  database: SyntheticPostgresDatabaseResource,
  descriptor: SyntheticPostgresCompositionDescriptor,
): () => Promise<void> {
  let closePromise: Promise<void> | undefined;
  return async () => {
    closePromise ??= Promise.allSettled([database.close()]).then((results) => {
      if (results.some((result) => result.status === 'rejected')) throw descriptor.closeError();
    });
    await closePromise;
  };
}

async function closeAfterFailedStartup(
  app: FastifyInstance | undefined,
  closeResources: (() => Promise<void>) | undefined,
  database: SyntheticPostgresDatabaseResource | undefined,
): Promise<void> {
  const resources: Promise<unknown>[] = [];
  if (app !== undefined) resources.push(app.close());
  if (closeResources !== undefined) resources.push(closeResources());
  else if (database !== undefined) resources.push(database.close());
  await Promise.allSettled(resources);
}

function requiredConfiguredValue(
  value: string | undefined,
  descriptor: SyntheticPostgresCompositionDescriptor,
): string {
  if (value === undefined) throw descriptor.invariantError();
  return value;
}

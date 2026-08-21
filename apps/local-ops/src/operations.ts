import { fileURLToPath } from 'node:url';

import {
  assertLocalDurableConfiguration,
  loadConfig,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import {
  PgTransactionPort,
  applySqlMigrations,
  createPool,
  fieldProtectorFromBase64Url,
  getSqlMigrationStatus,
  seedLocalDurableSyntheticProfile,
  type LocalDurableSeedResult,
  type SqlMigrationStatus,
} from '@parenting-assistant/db';
import {
  LOCAL_DURABLE_SYNTHETIC_MARKER,
  LOCAL_DURABLE_SYNTHETIC_PROFILE,
} from '@parenting-assistant/testkit';

const MIGRATION_DIRECTORY = fileURLToPath(
  new URL('../../../packages/db/migrations/', import.meta.url),
);

export type LocalMigrationResult = Readonly<{
  applied: readonly string[];
  status: SqlMigrationStatus;
}>;

export async function migrateLocalDurableDatabase(
  config: RuntimeConfig = loadConfig(),
): Promise<LocalMigrationResult> {
  assertLocalDurableConfiguration(config);
  const pool = createPool(required(config.DATABASE_URL));
  try {
    const applied = await applySqlMigrations(pool, MIGRATION_DIRECTORY);
    const status = await getSqlMigrationStatus(pool, MIGRATION_DIRECTORY);
    return Object.freeze({ applied: Object.freeze(applied), status });
  } finally {
    await pool.end();
  }
}

export async function localDurableMigrationStatus(
  config: RuntimeConfig = loadConfig(),
): Promise<SqlMigrationStatus> {
  assertLocalDurableConfiguration(config);
  const pool = createPool(required(config.DATABASE_URL));
  try {
    return await getSqlMigrationStatus(pool, MIGRATION_DIRECTORY);
  } finally {
    await pool.end();
  }
}

export async function seedLocalDurableDatabase(
  config: RuntimeConfig = loadConfig(),
): Promise<LocalDurableSeedResult> {
  assertLocalDurableConfiguration(config);
  const pool = createPool(required(config.DATABASE_URL));
  try {
    const status = await getSqlMigrationStatus(pool, MIGRATION_DIRECTORY);
    if (status.pendingCount !== 0) {
      throw new Error('LOCAL_DURABLE_MIGRATIONS_PENDING');
    }
    return await seedLocalDurableSyntheticProfile(
      new PgTransactionPort(pool),
      fieldProtectorFromBase64Url(required(config.FIELD_ENCRYPTION_KEY)),
      LOCAL_DURABLE_SYNTHETIC_PROFILE,
      LOCAL_DURABLE_SYNTHETIC_MARKER,
    );
  } finally {
    await pool.end();
  }
}

function required(value: string | undefined): string {
  if (value === undefined) throw new Error('LOCAL_DURABLE_CONFIGURATION_INVARIANT_FAILED');
  return value;
}

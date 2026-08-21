import type { FastifyInstance } from 'fastify';

import {
  assertPersistentSyntheticConfiguration,
  loadConfig,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import {
  PERSISTENT_SYNTHETIC_MARKER,
  PERSISTENT_SYNTHETIC_PROFILE,
} from '@parenting-assistant/testkit';

import {
  createSyntheticPostgresApiComposition,
  type SyntheticPostgresCompositionFactories,
  type SyntheticPostgresDatabaseResource,
} from './synthetic-postgres-composition.js';

export const PERSISTENT_SYNTHETIC_API_HOST = '127.0.0.1' as const;

export type PersistentSyntheticCompositionErrorCode =
  'PERSISTENT_SYNTHETIC_DATABASE_NOT_ISOLATED' | 'PERSISTENT_SYNTHETIC_CLOSE_FAILED';

export class PersistentSyntheticCompositionError extends Error {
  constructor(readonly code: PersistentSyntheticCompositionErrorCode) {
    super(code);
    this.name = 'PersistentSyntheticCompositionError';
  }
}

export type PersistentSyntheticDatabaseResource = SyntheticPostgresDatabaseResource;
export type PersistentSyntheticCompositionFactories = SyntheticPostgresCompositionFactories;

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

/** Builds the loopback-only PostgreSQL acceptance API profile. */
export async function createPersistentSyntheticApiComposition(
  options: CreatePersistentSyntheticApiOptions = {},
): Promise<PersistentSyntheticApiComposition> {
  const config = options.config ?? loadConfig();
  const composition = await createSyntheticPostgresApiComposition({
    config,
    descriptor: {
      assertConfiguration: assertPersistentSyntheticConfiguration,
      profile: PERSISTENT_SYNTHETIC_PROFILE,
      marker: PERSISTENT_SYNTHETIC_MARKER,
      markerTable: 'persistent_synthetic_runtime_marker',
      bindHost: PERSISTENT_SYNTHETIC_API_HOST,
      allowedHost: `${PERSISTENT_SYNTHETIC_API_HOST}:${config.PORT}`,
      databaseError: () =>
        new PersistentSyntheticCompositionError('PERSISTENT_SYNTHETIC_DATABASE_NOT_ISOLATED'),
      closeError: () =>
        new PersistentSyntheticCompositionError('PERSISTENT_SYNTHETIC_CLOSE_FAILED'),
      invariantError: () => new Error('PERSISTENT_SYNTHETIC_CONFIGURATION_INVARIANT_FAILED'),
    },
    ...(options.factories === undefined ? {} : { factories: options.factories }),
  });
  return Object.freeze({
    ...composition,
    host: PERSISTENT_SYNTHETIC_API_HOST,
  });
}

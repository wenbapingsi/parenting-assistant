import type { FastifyInstance } from 'fastify';

import {
  assertLocalDurableConfiguration,
  LOCAL_DURABLE_API_PORT,
  loadConfig,
  type RuntimeConfig,
} from '@parenting-assistant/config';
import {
  LOCAL_DURABLE_SYNTHETIC_MARKER,
  LOCAL_DURABLE_SYNTHETIC_PROFILE,
} from '@parenting-assistant/testkit';

import {
  createSyntheticPostgresApiComposition,
  type SyntheticPostgresCompositionFactories,
  type SyntheticPostgresDatabaseResource,
} from './synthetic-postgres-composition.js';

export const LOCAL_DURABLE_LOOPBACK_HOST = '127.0.0.1' as const;
export const LOCAL_DURABLE_COMPOSE_HOST = '0.0.0.0' as const;

export type LocalDurableCompositionErrorCode =
  'LOCAL_DURABLE_DATABASE_NOT_ISOLATED' | 'LOCAL_DURABLE_CLOSE_FAILED';

export class LocalDurableCompositionError extends Error {
  constructor(readonly code: LocalDurableCompositionErrorCode) {
    super(code);
    this.name = 'LocalDurableCompositionError';
  }
}

export type LocalDurableDatabaseResource = SyntheticPostgresDatabaseResource;
export type LocalDurableCompositionFactories = SyntheticPostgresCompositionFactories;

export type CreateLocalDurableApiOptions = Readonly<{
  config?: RuntimeConfig;
  factories?: Partial<LocalDurableCompositionFactories>;
}>;

export type LocalDurableApiComposition = Readonly<{
  app: FastifyInstance;
  host: typeof LOCAL_DURABLE_LOOPBACK_HOST | typeof LOCAL_DURABLE_COMPOSE_HOST;
  port: typeof LOCAL_DURABLE_API_PORT;
  allowedHost: string;
  close(): Promise<void>;
}>;

/** Builds the durable, synthetic-only local API without running migrations or seed. */
export async function createLocalDurableApiComposition(
  options: CreateLocalDurableApiOptions = {},
): Promise<LocalDurableApiComposition> {
  const config = options.config ?? loadConfig();
  const composition = await createSyntheticPostgresApiComposition({
    config,
    descriptor: {
      assertConfiguration: assertLocalDurableConfiguration,
      profile: {
        householdId: LOCAL_DURABLE_SYNTHETIC_PROFILE.householdId,
        channel: LOCAL_DURABLE_SYNTHETIC_PROFILE.channel,
        adapterId: 'mock-wechat',
        // The adapter pins the shared synthetic account only. It deliberately
        // leaves externalUserId to PostgreSQL ingress so either seeded spouse
        // resolves through their own encrypted channel binding.
        accountId: LOCAL_DURABLE_SYNTHETIC_PROFILE.members[0].accountId,
      },
      marker: LOCAL_DURABLE_SYNTHETIC_MARKER,
      markerTable: 'local_durable_synthetic_marker',
      bindHost:
        config.PA_LOCAL_DURABLE_DEPLOYMENT === 'compose'
          ? LOCAL_DURABLE_COMPOSE_HOST
          : LOCAL_DURABLE_LOOPBACK_HOST,
      allowedHost: `${LOCAL_DURABLE_LOOPBACK_HOST}:${LOCAL_DURABLE_API_PORT}`,
      databaseError: () => new LocalDurableCompositionError('LOCAL_DURABLE_DATABASE_NOT_ISOLATED'),
      closeError: () => new LocalDurableCompositionError('LOCAL_DURABLE_CLOSE_FAILED'),
      invariantError: () => new Error('LOCAL_DURABLE_CONFIGURATION_INVARIANT_FAILED'),
    },
    ...(options.factories === undefined ? {} : { factories: options.factories }),
  });
  return Object.freeze({
    ...composition,
    port: LOCAL_DURABLE_API_PORT,
  });
}

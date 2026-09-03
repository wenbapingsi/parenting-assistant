import { inspect } from 'node:util';

import { describe, expect, it } from 'vitest';

import {
  LOCAL_PILOT_RECOVERY_RUNNER_FAILED,
  LocalPilotRecoveryRunnerError,
  runLocalPilotRecovery,
} from './offline-purge-recovery-runner.js';

const SOCKET_DIRECTORY = '/run/parenting-pilot-recovery/postgresql';
const PASSWORD = 'A'.repeat(43);
const DATABASE_URL =
  `postgresql://parenting_pilot_synthetic_maintenance_v1:${PASSWORD}` +
  '@localhost/parenting_pilot_synthetic_v1?host=%2Frun%2Fparenting-pilot-recovery%2Fpostgresql';

describe('offline purge recovery runner bridge export', () => {
  it('fails closed for the current exact two-coordinate bridge input instead of returning fake success', async () => {
    let observed: unknown;
    try {
      await runLocalPilotRecovery(
        Object.freeze({ databaseUrl: DATABASE_URL, socketDirectory: SOCKET_DIRECTORY }),
      );
    } catch (error) {
      observed = error;
    }

    expect(observed).toBeInstanceOf(LocalPilotRecoveryRunnerError);
    expect(observed).toMatchObject({ code: LOCAL_PILOT_RECOVERY_RUNNER_FAILED });
    expect(String(observed)).toBe(
      'LocalPilotRecoveryRunnerError: LOCAL_PILOT_RECOVERY_RUNNER_FAILED',
    );
    expect(inspect(observed)).not.toContain(PASSWORD);
    expect(inspect(observed)).not.toContain(DATABASE_URL);
  });

  it.each([
    undefined,
    {},
    { databaseUrl: DATABASE_URL },
    { databaseUrl: DATABASE_URL, socketDirectory: SOCKET_DIRECTORY, extra: true },
    {
      databaseUrl: DATABASE_URL.replace('postgresql:', 'postgres:'),
      socketDirectory: SOCKET_DIRECTORY,
    },
    {
      databaseUrl: DATABASE_URL.replace('maintenance_v1', 'runtime_v1'),
      socketDirectory: SOCKET_DIRECTORY,
    },
    { databaseUrl: DATABASE_URL, socketDirectory: '/tmp/postgresql' },
  ])(
    'rejects missing, extra, or drifted bridge coordinates with one fixed error',
    async (value) => {
      await expect(runLocalPilotRecovery(value)).rejects.toThrow(
        LOCAL_PILOT_RECOVERY_RUNNER_FAILED,
      );
    },
  );
});

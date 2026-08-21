import { describe, expect, it } from 'vitest';

import type { FieldProtector, Queryable } from '@parenting-assistant/db';

import {
  LOCAL_DURABLE_DELIVERY_POLICY,
  LOCAL_DURABLE_DELIVERY_TIMING,
  PERSISTENT_SYNTHETIC_DELIVERY_POLICY,
  PERSISTENT_SYNTHETIC_DELIVERY_TIMING,
  assertLocalDurableDatabase,
  assertPersistentSyntheticDatabase,
} from './persistent-synthetic-runtime.js';

describe('persistent synthetic worker runtime contracts', () => {
  it('keeps queue and sender timing derived from one safe chain', () => {
    expect(PERSISTENT_SYNTHETIC_DELIVERY_TIMING.handlerTimeoutMs).toBe(
      PERSISTENT_SYNTHETIC_DELIVERY_POLICY.timeoutMs,
    );
    expect(PERSISTENT_SYNTHETIC_DELIVERY_TIMING.bullLockDurationMs).toBe(
      PERSISTENT_SYNTHETIC_DELIVERY_POLICY.lockDurationMs,
    );
    expect(
      PERSISTENT_SYNTHETIC_DELIVERY_TIMING.transportTimeoutMs +
        PERSISTENT_SYNTHETIC_DELIVERY_TIMING.finalizationReserveMs,
    ).toBeLessThan(PERSISTENT_SYNTHETIC_DELIVERY_TIMING.handlerTimeoutMs);
    expect(PERSISTENT_SYNTHETIC_DELIVERY_TIMING.handlerTimeoutMs).toBeLessThan(
      PERSISTENT_SYNTHETIC_DELIVERY_TIMING.bullLockDurationMs,
    );
    expect(PERSISTENT_SYNTHETIC_DELIVERY_TIMING.bullLockDurationMs).toBeLessThan(
      PERSISTENT_SYNTHETIC_DELIVERY_TIMING.leaseMs,
    );
    expect(LOCAL_DURABLE_DELIVERY_POLICY).toBe(PERSISTENT_SYNTHETIC_DELIVERY_POLICY);
    expect(LOCAL_DURABLE_DELIVERY_TIMING).toBe(PERSISTENT_SYNTHETIC_DELIVERY_TIMING);
  });

  it('accepts only the isolated marked synthetic household database', async () => {
    const accepted = queryable([
      {
        rows: [
          {
            profile_version: '1',
            household_id: syntheticHouseholdId(),
            canary_ciphertext: new Uint8Array([1]),
          },
        ],
        rowCount: 1,
      },
      { rows: [{ total: '1', foreign_total: '0' }], rowCount: 1 },
    ]);
    const rejected = queryable([
      {
        rows: [
          {
            profile_version: '1',
            household_id: syntheticHouseholdId(),
            canary_ciphertext: new Uint8Array([1]),
          },
        ],
        rowCount: 1,
      },
      { rows: [{ total: '2', foreign_total: '1' }], rowCount: 1 },
    ]);

    await expect(
      assertPersistentSyntheticDatabase(accepted, canaryProtector()),
    ).resolves.toBeUndefined();
    await expect(assertPersistentSyntheticDatabase(rejected, canaryProtector())).rejects.toThrow(
      'PERSISTENT_SYNTHETIC_DATABASE_REJECTED',
    );
  });

  it('uses the separate durable-local marker and canary for the same synthetic household', async () => {
    const accepted = queryable([
      {
        rows: [
          {
            profile_version: '1',
            household_id: syntheticHouseholdId(),
            canary_ciphertext: new Uint8Array([1]),
          },
        ],
        rowCount: 1,
      },
      { rows: [{ total: '1', foreign_total: '0' }], rowCount: 1 },
    ]);

    await expect(
      assertLocalDurableDatabase(accepted, localCanaryProtector()),
    ).resolves.toBeUndefined();
    const rejected = queryable([
      { rows: [], rowCount: 0 },
      { rows: [{ total: '1', foreign_total: '0' }], rowCount: 1 },
    ]);
    await expect(assertLocalDurableDatabase(rejected, localCanaryProtector())).rejects.toThrow(
      'LOCAL_DURABLE_DATABASE_REJECTED',
    );
  });
});

function syntheticHouseholdId(): string {
  return '018f2b6c-7a00-7000-8000-000000000001';
}

function canaryProtector(): FieldProtector {
  return {
    async protectString() {
      return new Uint8Array([1]);
    },
    async revealString() {
      return 'persistent-synthetic-field-key-canary-v1';
    },
    async keyedFingerprint() {
      return 'synthetic-fingerprint';
    },
  };
}

function localCanaryProtector(): FieldProtector {
  return {
    async protectString() {
      return new Uint8Array([1]);
    },
    async revealString() {
      return 'local-durable-synthetic-field-key-canary-v1';
    },
    async keyedFingerprint() {
      return 'synthetic-fingerprint';
    },
  };
}

function queryable(
  results: Array<Readonly<{ rows: readonly Record<string, unknown>[]; rowCount: number }>>,
): Queryable {
  return {
    async query() {
      const result = results.shift();
      if (result === undefined) throw new Error('Unexpected query');
      return result as never;
    },
  };
}

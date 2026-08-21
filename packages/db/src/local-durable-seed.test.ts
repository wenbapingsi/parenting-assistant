import type { QueryResult, QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import type { Queryable, TransactionPort } from './index.js';
import {
  LocalDurableSeedIntegrityError,
  seedLocalDurableSyntheticProfile,
  type LocalDurableSyntheticMarker,
  type LocalDurableSyntheticProfile,
} from './local-durable-seed.js';
import { NodeAes256GcmFieldProtector } from './node-field-protector.js';

const profile: LocalDurableSyntheticProfile = {
  kind: 'parenting-assistant-local-durable-synthetic',
  profileVersion: '1',
  requiredMigration: '0009_channel_webhook_security_events.up.sql',
  householdId: '018f2b6c-7a00-7000-8000-000000000001',
  childId: '018f2b6c-7a00-7000-8000-000000000005',
  timezone: 'Asia/Shanghai',
  channel: 'mock',
  members: [
    {
      memberId: '018f2b6c-7a00-7000-8000-000000000002',
      bindingId: '018f2b6c-7a00-7000-8000-000000000007',
      relationship: 'father',
      roles: ['system_admin', 'co_guardian'],
      accountId: 'synthetic-account',
      externalUserId: 'synthetic-wechat-husband',
    },
    {
      memberId: '018f2b6c-7a00-7000-8000-000000000003',
      bindingId: '018f2b6c-7a00-7000-8000-000000000008',
      relationship: 'mother',
      roles: ['family_steward', 'co_guardian'],
      accountId: 'synthetic-account',
      externalUserId: 'synthetic-wechat-wife',
    },
  ],
};

const marker: LocalDurableSyntheticMarker = {
  id: 'local-durable-synthetic-v1',
  profileVersion: '1',
  canary: 'local-durable-synthetic-field-key-canary-v1',
  canaryPurpose: 'local-durable-synthetic-canary:v1',
  canaryFieldName: 'canary',
};

describe('local durable synthetic seed', () => {
  it('creates both spouses, the child, bindings, and then verifies idempotently', async () => {
    const database = new SeedDatabase();
    const protector = fieldProtector(1);

    await expect(
      seedLocalDurableSyntheticProfile(database, protector, profile, marker),
    ).resolves.toEqual({
      state: 'created',
      profileVersion: '1',
      householdId: profile.householdId,
    });
    await expect(
      seedLocalDurableSyntheticProfile(database, protector, profile, marker),
    ).resolves.toEqual({
      state: 'already-current',
      profileVersion: '1',
      householdId: profile.householdId,
    });

    expect(database.households).toHaveLength(1);
    expect(database.users.map(({ id }) => id).sort()).toEqual(
      profile.members.map(({ memberId }) => memberId).sort(),
    );
    expect(database.memberships).toMatchObject([
      { relationship: 'father', roles: ['system_admin', 'co_guardian'] },
      { relationship: 'mother', roles: ['family_steward', 'co_guardian'] },
    ]);
    expect(database.children).toHaveLength(1);
    expect(database.identities).toHaveLength(2);
    expect(database.markers).toHaveLength(1);
  });

  it('rejects the wrong field key without modifying the current seed', async () => {
    const database = new SeedDatabase();
    await seedLocalDurableSyntheticProfile(database, fieldProtector(1), profile, marker);
    const snapshot = database.foundationSnapshot();

    await expect(
      seedLocalDurableSyntheticProfile(database, fieldProtector(2), profile, marker),
    ).rejects.toMatchObject({
      code: 'LOCAL_DURABLE_SEED_INTEGRITY_FAILED',
      message: 'Local durable marker failed field-key verification',
    });
    expect(database.foundationSnapshot()).toEqual(snapshot);
  });

  it('refuses to adopt an unmarked database containing foundation data', async () => {
    const database = new SeedDatabase();
    database.households.push({
      id: profile.householdId,
      timezone: 'Asia/Shanghai',
      status: 'active',
    });

    await expect(
      seedLocalDurableSyntheticProfile(database, fieldProtector(1), profile, marker),
    ).rejects.toMatchObject({
      code: 'LOCAL_DURABLE_SEED_INTEGRITY_FAILED',
      message: 'Refusing to seed a database containing unknown foundation data',
    });
    expect(database.users).toHaveLength(0);
    expect(database.markers).toHaveLength(0);
  });

  it('fails closed when an extra household appears after seeding', async () => {
    const database = new SeedDatabase();
    const protector = fieldProtector(1);
    await seedLocalDurableSyntheticProfile(database, protector, profile, marker);
    database.households.push({
      id: '018f2b6c-7a00-7000-8000-000000000009',
      timezone: 'Asia/Shanghai',
      status: 'active',
    });

    await expect(
      seedLocalDurableSyntheticProfile(database, protector, profile, marker),
    ).rejects.toMatchObject({
      code: 'LOCAL_DURABLE_SEED_INTEGRITY_FAILED',
      message: 'Local durable database contains an unknown or altered household',
    });
  });

  it('requires the complete managed migration ledger', async () => {
    const database = new SeedDatabase();
    database.latestMigration = '0008_runtime_recovery_and_operator_repairs.up.sql';

    await expect(
      seedLocalDurableSyntheticProfile(database, fieldProtector(1), profile, marker),
    ).rejects.toBeInstanceOf(LocalDurableSeedIntegrityError);
    expect(database.markerTableCreated).toBe(false);
  });

  it('rejects malformed or non-spouse descriptors before opening a transaction', async () => {
    const database = new SeedDatabase();
    const invalid = {
      ...profile,
      members: [profile.members[0], { ...profile.members[1], relationship: 'father' }],
    } as unknown as LocalDurableSyntheticProfile;

    await expect(
      seedLocalDurableSyntheticProfile(database, fieldProtector(1), invalid, marker),
    ).rejects.toMatchObject({ code: 'LOCAL_DURABLE_SEED_INTEGRITY_FAILED' });
    expect(database.transactionCount).toBe(0);
  });
});

type Household = { id: string; timezone: string; status: string };
type User = { id: string };
type Membership = {
  id: string;
  household_id: string;
  user_id: string;
  roles: string[];
  status: string;
  relationship: string;
  version: number;
};
type Child = { id: string; household_id: string; status: string; version: number };
type Identity = {
  id: string;
  household_id: string;
  user_id: string;
  channel: string;
  account_id_ciphertext: Buffer;
  external_user_id_ciphertext: Buffer;
  address_fingerprint: string;
  status: string;
  version: number;
};
type Marker = {
  id: string;
  profile_version: string;
  household_id: string;
  canary_ciphertext: Buffer;
};

class SeedDatabase implements TransactionPort, Queryable {
  latestMigration = profile.requiredMigration;
  markerTableCreated = false;
  transactionCount = 0;
  readonly households: Household[] = [];
  readonly users: User[] = [];
  readonly memberships: Membership[] = [];
  readonly children: Child[] = [];
  readonly identities: Identity[] = [];
  readonly markers: Marker[] = [];

  async withTransaction<T>(operation: (client: Queryable) => Promise<T>): Promise<T> {
    this.transactionCount += 1;
    return await operation(this);
  }

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<R>> {
    if (text.includes('pg_advisory_xact_lock')) return rows<R>([]);
    if (text.includes('SELECT name FROM schema_migrations')) {
      return rows<R>([{ name: this.latestMigration }]);
    }
    if (text.includes('CREATE TABLE IF NOT EXISTS local_durable_synthetic_marker')) {
      this.markerTableCreated = true;
      return rows<R>([]);
    }
    if (text.includes('REVOKE ALL ON TABLE local_durable_synthetic_marker')) return rows<R>([]);
    if (text.includes('FROM local_durable_synthetic_marker') && text.includes('ORDER BY id')) {
      return rows<R>(this.markers);
    }
    if (text.includes('(SELECT count(*)::text FROM households)')) {
      return rows<R>([
        {
          household_count: String(this.households.length),
          user_count: String(this.users.length),
          membership_count: String(this.memberships.length),
          child_count: String(this.children.length),
          identity_count: String(this.identities.length),
        },
      ]);
    }
    if (text.includes('INSERT INTO households')) {
      this.households.push({
        id: requiredString(values[0]),
        timezone: requiredString(values[1]),
        status: 'active',
      });
      return rows<R>([]);
    }
    if (text.includes('INSERT INTO users')) {
      this.users.push({ id: requiredString(values[0]) });
      return rows<R>([]);
    }
    if (text.includes('INSERT INTO household_memberships')) {
      this.memberships.push({
        id: requiredString(values[0]),
        household_id: requiredString(values[1]),
        user_id: requiredString(values[0]),
        roles: requiredStrings(values[2]),
        status: 'active',
        relationship: requiredString(values[3]),
        version: 1,
      });
      return rows<R>([]);
    }
    if (text.includes('INSERT INTO children')) {
      this.children.push({
        id: requiredString(values[0]),
        household_id: requiredString(values[1]),
        status: 'active',
        version: 1,
      });
      return rows<R>([]);
    }
    if (text.includes('INSERT INTO channel_identities')) {
      this.identities.push({
        id: requiredString(values[0]),
        household_id: requiredString(values[1]),
        user_id: requiredString(values[2]),
        channel: requiredString(values[3]),
        account_id_ciphertext: requiredBuffer(values[4]),
        external_user_id_ciphertext: requiredBuffer(values[5]),
        address_fingerprint: requiredString(values[6]),
        status: 'active',
        version: 1,
      });
      return rows<R>([]);
    }
    if (text.includes('INSERT INTO local_durable_synthetic_marker')) {
      this.markers.push({
        id: requiredString(values[0]),
        profile_version: requiredString(values[1]),
        household_id: requiredString(values[2]),
        canary_ciphertext: requiredBuffer(values[3]),
      });
      return rows<R>([]);
    }
    if (text.includes('SELECT id, timezone, status FROM households')) {
      return rows<R>([...this.households].sort(byId));
    }
    if (text.includes('SELECT id FROM users ORDER BY id')) {
      return rows<R>([...this.users].sort(byId));
    }
    if (text.includes('FROM household_memberships ORDER BY id')) {
      return rows<R>([...this.memberships].sort(byId));
    }
    if (text.includes('FROM children ORDER BY id')) {
      return rows<R>([...this.children].sort(byId));
    }
    if (text.includes('FROM channel_identities ORDER BY id')) {
      return rows<R>([...this.identities].sort(byId));
    }
    throw new Error(`Unhandled seed query: ${text}`);
  }

  foundationSnapshot(): string {
    return JSON.stringify({
      households: this.households,
      users: this.users,
      memberships: this.memberships,
      children: this.children,
      identities: this.identities,
      markers: this.markers,
    });
  }
}

function fieldProtector(fill: number): NodeAes256GcmFieldProtector {
  return new NodeAes256GcmFieldProtector(Buffer.alloc(32, fill));
}

function rows<R extends QueryResultRow>(values: readonly unknown[]): QueryResult<R> {
  const resultRows = values as R[];
  return {
    command: 'SELECT',
    rowCount: resultRows.length,
    oid: 0,
    fields: [],
    rows: resultRows,
  };
}

function requiredString(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Expected fake query string value');
  return value;
}

function requiredStrings(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error('Expected fake query string array value');
  }
  return [...(value as string[])];
}

function requiredBuffer(value: unknown): Buffer {
  if (!Buffer.isBuffer(value)) throw new Error('Expected fake query Buffer value');
  return Buffer.from(value);
}

function byId(left: { id: string }, right: { id: string }): number {
  return left.id.localeCompare(right.id, 'en');
}

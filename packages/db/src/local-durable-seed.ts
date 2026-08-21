import type { QueryResultRow } from 'pg';

import {
  CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  canonicalizeChannelIdentityAddress,
} from './household-governance.js';
import type { FieldProtector } from './field-protection.js';
import type { Queryable, TransactionPort } from './index.js';

const LOCAL_SEED_LOCK = 'parenting-assistant.local-durable-synthetic-seed.v1';
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const SAFE_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,199}$/u;

export type LocalDurableSyntheticMember = Readonly<{
  memberId: string;
  bindingId: string;
  relationship: 'father' | 'mother';
  roles: readonly ('system_admin' | 'family_steward' | 'co_guardian')[];
  accountId: string;
  externalUserId: string;
}>;

export type LocalDurableSyntheticProfile = Readonly<{
  kind: 'parenting-assistant-local-durable-synthetic';
  profileVersion: '1';
  requiredMigration: string;
  householdId: string;
  childId: string;
  timezone: 'Asia/Shanghai';
  channel: 'mock';
  members: readonly [LocalDurableSyntheticMember, LocalDurableSyntheticMember];
}>;

export type LocalDurableSyntheticMarker = Readonly<{
  id: string;
  profileVersion: '1';
  canary: string;
  canaryPurpose: string;
  canaryFieldName: string;
}>;

export type LocalDurableSeedResult = Readonly<{
  state: 'created' | 'already-current';
  profileVersion: '1';
  householdId: string;
}>;

type MarkerRow = QueryResultRow & {
  id: string;
  profile_version: string;
  household_id: string;
  canary_ciphertext: Buffer;
};

type HouseholdRow = QueryResultRow & {
  id: string;
  timezone: string;
  status: string;
};

type MembershipRow = QueryResultRow & {
  id: string;
  household_id: string;
  user_id: string;
  roles: string[];
  status: string;
  relationship: string;
  version: number;
};

type ChildRow = QueryResultRow & {
  id: string;
  household_id: string;
  status: string;
  version: number;
};

type IdentityRow = QueryResultRow & {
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

export class LocalDurableSeedIntegrityError extends Error {
  readonly code = 'LOCAL_DURABLE_SEED_INTEGRITY_FAILED';

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'LocalDurableSeedIntegrityError';
  }
}

/**
 * Seeds a dedicated local database with public synthetic identities only.
 * Existing or unknown foundation data is never overwritten, deleted, or
 * adopted. A rerun authenticates the marker canary and verifies every fixed
 * foundation row before reporting success.
 */
export async function seedLocalDurableSyntheticProfile(
  transactions: TransactionPort,
  protector: FieldProtector,
  profile: LocalDurableSyntheticProfile,
  marker: LocalDurableSyntheticMarker,
): Promise<LocalDurableSeedResult> {
  validateDescriptor(profile, marker);
  return await transactions.withTransaction(async (transaction) => {
    await transaction.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [LOCAL_SEED_LOCK]);
    await requireCurrentMigration(transaction, profile.requiredMigration);
    await ensureMarkerTable(transaction);

    const markers = await transaction.query<MarkerRow>(
      `SELECT id, profile_version, household_id, canary_ciphertext
       FROM local_durable_synthetic_marker
       ORDER BY id ASC`,
    );
    if (markers.rows.length === 0) {
      await requireEmptyFoundation(transaction);
      await insertProfile(transaction, protector, profile, marker);
      return Object.freeze({
        state: 'created' as const,
        profileVersion: profile.profileVersion,
        householdId: profile.householdId,
      });
    }

    if (markers.rows.length !== 1) {
      throw integrity('Local durable marker table contains an unknown profile');
    }
    const persistedMarker = markers.rows[0];
    if (
      persistedMarker === undefined ||
      persistedMarker.id !== marker.id ||
      persistedMarker.profile_version !== marker.profileVersion ||
      persistedMarker.household_id !== profile.householdId
    ) {
      throw integrity('Local durable marker does not match the requested synthetic profile');
    }
    await revealAndVerifyCanary(protector, profile, marker, persistedMarker.canary_ciphertext);
    await verifyFoundation(transaction, protector, profile);
    return Object.freeze({
      state: 'already-current' as const,
      profileVersion: profile.profileVersion,
      householdId: profile.householdId,
    });
  });
}

async function requireCurrentMigration(
  transaction: Queryable,
  requiredMigration: string,
): Promise<void> {
  try {
    const result = await transaction.query<{ name: string } & QueryResultRow>(
      `SELECT name FROM schema_migrations ORDER BY name DESC LIMIT 1`,
    );
    if (result.rows[0]?.name !== requiredMigration) {
      throw integrity('Local durable seed requires the complete current migration set');
    }
  } catch (error) {
    if (error instanceof LocalDurableSeedIntegrityError) throw error;
    throw integrity('Local durable seed requires the managed migration ledger', error);
  }
}

async function ensureMarkerTable(transaction: Queryable): Promise<void> {
  await transaction.query(
    `CREATE TABLE IF NOT EXISTS local_durable_synthetic_marker (
       id text PRIMARY KEY,
       profile_version text NOT NULL,
       household_id uuid NOT NULL UNIQUE REFERENCES households(id),
       canary_ciphertext bytea NOT NULL,
       created_at timestamptz NOT NULL
     )`,
  );
  await transaction.query('REVOKE ALL ON TABLE local_durable_synthetic_marker FROM PUBLIC');
}

async function requireEmptyFoundation(transaction: Queryable): Promise<void> {
  const result = await transaction.query<
    QueryResultRow & {
      household_count: string;
      user_count: string;
      membership_count: string;
      child_count: string;
      identity_count: string;
    }
  >(
    `SELECT
       (SELECT count(*)::text FROM households) AS household_count,
       (SELECT count(*)::text FROM users) AS user_count,
       (SELECT count(*)::text FROM household_memberships) AS membership_count,
       (SELECT count(*)::text FROM children) AS child_count,
       (SELECT count(*)::text FROM channel_identities) AS identity_count`,
  );
  const counts = result.rows[0];
  if (
    counts === undefined ||
    [
      counts.household_count,
      counts.user_count,
      counts.membership_count,
      counts.child_count,
      counts.identity_count,
    ].some((value) => value !== '0')
  ) {
    throw integrity('Refusing to seed a database containing unknown foundation data');
  }
}

async function insertProfile(
  transaction: Queryable,
  protector: FieldProtector,
  profile: LocalDurableSyntheticProfile,
  marker: LocalDurableSyntheticMarker,
): Promise<void> {
  const now = new Date();
  const protectedMembers = await Promise.all(
    profile.members.map(async (member) => ({
      member,
      ...(await protectIdentity(protector, profile, member)),
    })),
  );
  const canaryCiphertext = await protector.protectString(marker.canary, {
    purpose: marker.canaryPurpose,
    householdId: profile.householdId,
    recordId: profile.householdId,
    fieldName: marker.canaryFieldName,
  });

  await transaction.query(
    `INSERT INTO households (id, timezone, status, created_at, updated_at)
     VALUES ($1, $2, 'active', $3, $3)`,
    [profile.householdId, profile.timezone, now],
  );
  for (const member of protectedMembers) {
    await transaction.query('INSERT INTO users (id, created_at) VALUES ($1, $2)', [
      member.member.memberId,
      now,
    ]);
    await transaction.query(
      `INSERT INTO household_memberships
         (id, household_id, user_id, roles, status, relationship, version, created_at, updated_at)
       VALUES ($1, $2, $1, $3, 'active', $4, 1, $5, $5)`,
      [
        member.member.memberId,
        profile.householdId,
        [...member.member.roles],
        member.member.relationship,
        now,
      ],
    );
  }
  await transaction.query(
    `INSERT INTO children
       (id, household_id, status, version, created_at, updated_at)
     VALUES ($1, $2, 'active', 1, $3, $3)`,
    [profile.childId, profile.householdId, now],
  );
  for (const protectedMember of protectedMembers) {
    await transaction.query(
      `INSERT INTO channel_identities
         (id, household_id, user_id, channel, account_id_ciphertext,
          external_user_id_ciphertext, address_fingerprint, status, version, bound_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', 1, $8)`,
      [
        protectedMember.member.bindingId,
        profile.householdId,
        protectedMember.member.memberId,
        profile.channel,
        Buffer.from(protectedMember.accountCiphertext),
        Buffer.from(protectedMember.externalUserCiphertext),
        protectedMember.addressFingerprint,
        now,
      ],
    );
  }
  await transaction.query(
    `INSERT INTO local_durable_synthetic_marker
       (id, profile_version, household_id, canary_ciphertext, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [marker.id, marker.profileVersion, profile.householdId, Buffer.from(canaryCiphertext), now],
  );
}

async function verifyFoundation(
  transaction: Queryable,
  protector: FieldProtector,
  profile: LocalDurableSyntheticProfile,
): Promise<void> {
  const [households, users, memberships, children, identities] = await Promise.all([
    transaction.query<HouseholdRow>(`SELECT id, timezone, status FROM households ORDER BY id ASC`),
    transaction.query<{ id: string } & QueryResultRow>(`SELECT id FROM users ORDER BY id ASC`),
    transaction.query<MembershipRow>(
      `SELECT id, household_id, user_id, roles, status, relationship, version
       FROM household_memberships ORDER BY id ASC`,
    ),
    transaction.query<ChildRow>(
      `SELECT id, household_id, status, version FROM children ORDER BY id ASC`,
    ),
    transaction.query<IdentityRow>(
      `SELECT id, household_id, user_id, channel, account_id_ciphertext,
              external_user_id_ciphertext, address_fingerprint, status, version
       FROM channel_identities ORDER BY id ASC`,
    ),
  ]);
  if (
    households.rows.length !== 1 ||
    households.rows[0]?.id !== profile.householdId ||
    households.rows[0].timezone !== profile.timezone ||
    households.rows[0].status !== 'active'
  ) {
    throw integrity('Local durable database contains an unknown or altered household');
  }

  const expectedMembers = [...profile.members].sort((left, right) =>
    left.memberId.localeCompare(right.memberId, 'en'),
  );
  if (
    users.rows.length !== expectedMembers.length ||
    expectedMembers.some((member, index) => users.rows[index]?.id !== member.memberId)
  ) {
    throw integrity('Local durable database contains unknown or altered users');
  }
  if (
    memberships.rows.length !== expectedMembers.length ||
    expectedMembers.some((member, index) => {
      const row = memberships.rows[index];
      return (
        row === undefined ||
        row.id !== member.memberId ||
        row.household_id !== profile.householdId ||
        row.user_id !== member.memberId ||
        row.status !== 'active' ||
        row.relationship !== member.relationship ||
        row.version !== 1 ||
        !sameStrings(row.roles, member.roles)
      );
    })
  ) {
    throw integrity('Local durable database contains unknown or altered memberships');
  }
  if (
    children.rows.length !== 1 ||
    children.rows[0]?.id !== profile.childId ||
    children.rows[0].household_id !== profile.householdId ||
    children.rows[0].status !== 'active' ||
    children.rows[0].version !== 1
  ) {
    throw integrity('Local durable database contains an unknown or altered child');
  }

  const expectedBindings = [...profile.members].sort((left, right) =>
    left.bindingId.localeCompare(right.bindingId, 'en'),
  );
  if (identities.rows.length !== expectedBindings.length) {
    throw integrity('Local durable database contains unknown channel bindings');
  }
  for (let index = 0; index < expectedBindings.length; index += 1) {
    const member = expectedBindings[index];
    const row = identities.rows[index];
    if (member === undefined || row === undefined) {
      throw integrity('Local durable channel binding set is incomplete');
    }
    const expectedFingerprint = await protector.keyedFingerprint(
      canonicalizeChannelIdentityAddress({
        channel: profile.channel,
        accountId: member.accountId,
        externalUserId: member.externalUserId,
      }),
      CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
    );
    if (
      row.id !== member.bindingId ||
      row.household_id !== profile.householdId ||
      row.user_id !== member.memberId ||
      row.channel !== profile.channel ||
      row.address_fingerprint !== expectedFingerprint ||
      row.status !== 'active' ||
      row.version !== 1
    ) {
      throw integrity('Local durable database contains an altered channel binding');
    }
    try {
      const coordinates = identityCoordinates(profile, member);
      const [accountId, externalUserId] = await Promise.all([
        protector.revealString(row.account_id_ciphertext, {
          ...coordinates,
          purpose: 'channel-identity-account-id:v1',
          fieldName: 'accountId',
        }),
        protector.revealString(row.external_user_id_ciphertext, {
          ...coordinates,
          purpose: 'channel-identity-external-user-id:v1',
          fieldName: 'externalUserId',
        }),
      ]);
      if (accountId !== member.accountId || externalUserId !== member.externalUserId) {
        throw integrity('Local durable channel binding plaintext does not match its profile');
      }
    } catch (error) {
      if (error instanceof LocalDurableSeedIntegrityError) throw error;
      throw integrity('Local durable channel binding failed key verification', error);
    }
  }
}

async function protectIdentity(
  protector: FieldProtector,
  profile: LocalDurableSyntheticProfile,
  member: LocalDurableSyntheticMember,
): Promise<{
  accountCiphertext: Uint8Array;
  externalUserCiphertext: Uint8Array;
  addressFingerprint: string;
}> {
  const coordinates = identityCoordinates(profile, member);
  const [accountCiphertext, externalUserCiphertext, addressFingerprint] = await Promise.all([
    protector.protectString(member.accountId, {
      ...coordinates,
      purpose: 'channel-identity-account-id:v1',
      fieldName: 'accountId',
    }),
    protector.protectString(member.externalUserId, {
      ...coordinates,
      purpose: 'channel-identity-external-user-id:v1',
      fieldName: 'externalUserId',
    }),
    protector.keyedFingerprint(
      canonicalizeChannelIdentityAddress({
        channel: profile.channel,
        accountId: member.accountId,
        externalUserId: member.externalUserId,
      }),
      CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
    ),
  ]);
  return { accountCiphertext, externalUserCiphertext, addressFingerprint };
}

function identityCoordinates(
  profile: LocalDurableSyntheticProfile,
  member: LocalDurableSyntheticMember,
): Readonly<{
  recordId: string;
  householdId: string;
  memberId: string;
  channel: string;
}> {
  return {
    recordId: member.bindingId,
    householdId: profile.householdId,
    memberId: member.memberId,
    channel: profile.channel,
  };
}

async function revealAndVerifyCanary(
  protector: FieldProtector,
  profile: LocalDurableSyntheticProfile,
  marker: LocalDurableSyntheticMarker,
  ciphertext: Buffer,
): Promise<void> {
  try {
    const canary = await protector.revealString(ciphertext, {
      purpose: marker.canaryPurpose,
      householdId: profile.householdId,
      recordId: profile.householdId,
      fieldName: marker.canaryFieldName,
    });
    if (canary !== marker.canary) {
      throw integrity('Local durable marker canary does not match its profile');
    }
  } catch (error) {
    if (error instanceof LocalDurableSeedIntegrityError) throw error;
    throw integrity('Local durable marker failed field-key verification', error);
  }
}

function validateDescriptor(
  profile: LocalDurableSyntheticProfile,
  marker: LocalDurableSyntheticMarker,
): void {
  const members = profile.members;
  if (
    profile.kind !== 'parenting-assistant-local-durable-synthetic' ||
    profile.profileVersion !== '1' ||
    profile.timezone !== 'Asia/Shanghai' ||
    profile.channel !== 'mock' ||
    !MIGRATION_NAME.test(profile.requiredMigration) ||
    !UUID_V7.test(profile.householdId) ||
    !UUID_V7.test(profile.childId) ||
    profile.householdId === profile.childId ||
    members.length !== 2 ||
    !SAFE_VALUE.test(marker.id) ||
    marker.profileVersion !== profile.profileVersion ||
    marker.canary.length < 16 ||
    marker.canary.length > 200 ||
    !SAFE_VALUE.test(marker.canaryPurpose) ||
    !SAFE_VALUE.test(marker.canaryFieldName)
  ) {
    throw integrity('Local durable synthetic seed descriptor is invalid');
  }
  const ids = new Set([profile.householdId, profile.childId]);
  const addresses = new Set<string>();
  const relationships = new Set<string>();
  for (const member of members) {
    const expectedRoles =
      member.relationship === 'father'
        ? (['system_admin', 'co_guardian'] as const)
        : (['family_steward', 'co_guardian'] as const);
    if (
      !UUID_V7.test(member.memberId) ||
      !UUID_V7.test(member.bindingId) ||
      ids.has(member.memberId) ||
      ids.has(member.bindingId) ||
      !SAFE_VALUE.test(member.accountId) ||
      !SAFE_VALUE.test(member.externalUserId) ||
      !member.accountId.startsWith('synthetic-') ||
      !member.externalUserId.startsWith('synthetic-') ||
      !sameStrings(member.roles, expectedRoles)
    ) {
      throw integrity('Local durable synthetic member descriptor is invalid');
    }
    ids.add(member.memberId);
    ids.add(member.bindingId);
    relationships.add(member.relationship);
    const address = `${profile.channel}\0${member.accountId}\0${member.externalUserId}`;
    if (addresses.has(address)) {
      throw integrity('Local durable synthetic channel addresses must be unique');
    }
    addresses.add(address);
  }
  if (!relationships.has('father') || !relationships.has('mother')) {
    throw integrity('Local durable synthetic profile requires father and mother members');
  }
}

const MIGRATION_NAME = /^\d{4}_[a-z0-9]+(?:_[a-z0-9]+)*\.up\.sql$/u;

function sameStrings(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    [...left].sort().every((value, index) => value === [...right].sort()[index])
  );
}

function integrity(message: string, cause?: unknown): LocalDurableSeedIntegrityError {
  return cause === undefined
    ? new LocalDurableSeedIntegrityError(message)
    : new LocalDurableSeedIntegrityError(message, { cause });
}

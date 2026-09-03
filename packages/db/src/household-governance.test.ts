import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import {
  HouseholdGovernanceRepositoryConflictError,
  HouseholdGovernanceService,
  type ChannelIdentityBinding,
  type HouseholdInitializationRecord,
  type HouseholdRecord,
  type VerifiedChannelIdentity,
} from '@parenting-assistant/domain';
import { Client, type QueryResult, type QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  PgHouseholdGovernanceRepository,
  type FieldProtectionContext,
  type FieldProtector,
  type Queryable,
  type TransactionPort,
} from './index.js';

const HOUSEHOLD_ID = opaqueId<HouseholdRecord['id']>('00000000-0000-7000-8000-000000000001');
const OTHER_HOUSEHOLD_ID = opaqueId<HouseholdRecord['id']>('00000000-0000-7000-8000-000000000011');
const MEMBER_ID = opaqueId<ChannelIdentityBinding['memberId']>(
  '00000000-0000-7000-8000-000000000002',
);
const BINDING_ID = opaqueId<ChannelIdentityBinding['id']>('00000000-0000-7000-8000-000000000003');
const OTHER_MEMBER_ID = opaqueId<ChannelIdentityBinding['memberId']>(
  '00000000-0000-7000-8000-000000000004',
);
const CREATED_AT = new Date('2026-08-14T05:00:00.000Z');

describe('PostgreSQL household governance repository', () => {
  it('fails closed when no field protector is configured', () => {
    const db = new HandlerQueryable(() => queryResult([], 0));
    expect(
      () =>
        new PgHouseholdGovernanceRepository({
          transactionPort: new DirectTransactionPort(db),
        }),
    ).toThrow(MissingFieldProtectorError);
  });

  it('stores no plaintext channel account or external-user locator', async () => {
    const protector = new TestFieldProtector();
    let stored: Record<string, unknown> | undefined;
    const db = new HandlerQueryable((text, values = []) => {
      if (text.includes('pg_advisory_xact_lock')) {
        return queryResult([{}], 1);
      }
      if (text.includes('INSERT INTO channel_identities')) {
        stored = {
          id: values[0],
          household_id: values[1],
          user_id: values[2],
          channel: values[3],
          account_id_ciphertext: values[4],
          external_user_id_ciphertext: values[5],
          address_fingerprint: values[6],
          status: values[7],
          version: values[8],
          bound_at: values[9],
          revoked_at: values[10],
        };
        return queryResult([], 1);
      }
      if (text.includes('FROM channel_identities AS identity')) {
        return queryResult(stored === undefined ? [] : [stored], stored === undefined ? 0 : 1);
      }
      if (text.includes('FROM channel_identities')) {
        return queryResult(stored === undefined ? [] : [stored], stored === undefined ? 0 : 1);
      }
      if (text.includes('FROM household_memberships')) {
        return queryResult([{ user_id: MEMBER_ID }], 1);
      }
      throw new Error(`Unexpected SQL in test: ${text}`);
    });
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: protector,
    });
    const address = {
      channel: 'mock_wechat',
      accountId: 'sensitive-account-id',
      externalUserId: 'sensitive-external-user-id',
    };
    const binding: ChannelIdentityBinding = {
      id: BINDING_ID,
      householdId: HOUSEHOLD_ID,
      memberId: MEMBER_ID,
      address,
      status: 'active',
      version: 1,
      createdAt: CREATED_AT,
    };

    await repository.transaction(async (transaction) => {
      await transaction.insertBinding(binding);
      await expect(transaction.findBindingByAddress(address)).resolves.toEqual(binding);
    });

    const stringParameters = db.calls.flatMap((call) =>
      call.values.filter((value): value is string => typeof value === 'string'),
    );
    expect(stringParameters).not.toContain(address.accountId);
    expect(stringParameters).not.toContain(address.externalUserId);
    expect(db.calls[0]?.text).not.toMatch(/\baccount_id\b(?!_ciphertext)/);
    expect(stored?.['address_fingerprint']).toMatch(/^test-keyed-fingerprint-/);
    expect(stored?.['account_id_ciphertext']).toBeInstanceOf(Uint8Array);
    expect(stored?.['external_user_id_ciphertext']).toBeInstanceOf(Uint8Array);
    const addressLockIndex = db.calls.findIndex((call) =>
      call.text.includes('pg_advisory_xact_lock'),
    );
    const bindingInsertIndex = db.calls.findIndex((call) =>
      call.text.includes('INSERT INTO channel_identities'),
    );
    expect(addressLockIndex).toBeGreaterThanOrEqual(0);
    expect(addressLockIndex).toBeLessThan(bindingInsertIndex);
    expect(db.calls[addressLockIndex]?.values[0]).toMatch(
      /^channel-identity-address:mock_wechat:test-keyed-fingerprint-/,
    );
    expect(
      db.calls.find((call) => call.text.includes('FROM household_memberships'))?.text,
    ).toContain('FOR UPDATE');
    expect(
      db.calls.find((call) => call.text.includes('FROM channel_identities AS identity'))?.text,
    ).toContain('FOR UPDATE OF identity');
  });

  it('takes the canonical address lock before every binding state transition', async () => {
    const db = new HandlerQueryable((text) => {
      if (text.includes('pg_advisory_xact_lock')) return queryResult([{}], 1);
      if (text.includes('UPDATE channel_identities')) return queryResult([], 1);
      throw new Error(`Unexpected SQL in binding transition test: ${text}`);
    });
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: new TestFieldProtector(),
    });
    await repository.transaction((transaction) =>
      transaction.saveBinding({
        id: BINDING_ID,
        householdId: HOUSEHOLD_ID,
        memberId: MEMBER_ID,
        address: {
          channel: 'mock_wechat',
          accountId: 'sensitive-account-id',
          externalUserId: 'sensitive-external-user-id',
        },
        status: 'active',
        version: 2,
        createdAt: CREATED_AT,
      }),
    );
    const lockIndex = db.calls.findIndex((call) => call.text.includes('pg_advisory_xact_lock'));
    const updateIndex = db.calls.findIndex((call) =>
      call.text.includes('UPDATE channel_identities'),
    );
    expect(lockIndex).toBeGreaterThanOrEqual(0);
    expect(lockIndex).toBeLessThan(updateIndex);
    expect(db.calls[lockIndex]?.values[0]).toMatch(
      /^channel-identity-address:mock_wechat:test-keyed-fingerprint-/,
    );
  });

  it('fails closed when protected address data and its keyed fingerprint disagree', async () => {
    const protector = new TestFieldProtector();
    const account = await protector.protectString(
      'account',
      bindingContext('channel-identity-account-id:v1', 'accountId'),
    );
    const external = await protector.protectString(
      'external',
      bindingContext('channel-identity-external-user-id:v1', 'externalUserId'),
    );
    const db = new HandlerQueryable(() =>
      queryResult(
        [
          {
            id: BINDING_ID,
            household_id: HOUSEHOLD_ID,
            user_id: MEMBER_ID,
            channel: 'mock',
            account_id_ciphertext: account,
            external_user_id_ciphertext: external,
            address_fingerprint: 'test-keyed-fingerprint-tampered',
            status: 'active',
            version: 1,
            bound_at: CREATED_AT,
            revoked_at: null,
          },
        ],
        1,
      ),
    );
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: protector,
    });
    await expect(
      repository.transaction((transaction) => transaction.findBindingById(BINDING_ID)),
    ).rejects.toBeInstanceOf(FieldProtectionIntegrityError);
  });

  it('binds channel locator ciphertext to the immutable member and channel coordinates', async () => {
    const protector = new TestFieldProtector();
    const account = await protector.protectString(
      'account',
      bindingContext('channel-identity-account-id:v1', 'accountId'),
    );
    const external = await protector.protectString(
      'external',
      bindingContext('channel-identity-external-user-id:v1', 'externalUserId'),
    );
    const row = {
      id: BINDING_ID,
      household_id: HOUSEHOLD_ID,
      user_id: OTHER_MEMBER_ID,
      channel: 'mock',
      account_id_ciphertext: account,
      external_user_id_ciphertext: external,
      address_fingerprint: 'test-keyed-fingerprint-00000001',
      status: 'active',
      version: 1,
      bound_at: CREATED_AT,
      revoked_at: null,
    };
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(
        new HandlerQueryable((text) => {
          if (text.includes('FROM household_memberships')) {
            return queryResult([{ user_id: OTHER_MEMBER_ID }], 1);
          }
          return queryResult([row], 1);
        }),
      ),
      fieldProtector: protector,
    });

    await expect(
      repository.transaction((transaction) => transaction.findBindingById(BINDING_ID)),
    ).rejects.toBeInstanceOf(FieldProtectionIntegrityError);
  });

  it('stores the initialization payload fingerprint only as context-bound ciphertext', async () => {
    const protector = new TestFieldProtector();
    let stored: Record<string, unknown> | undefined;
    const db = new HandlerQueryable((text, values = []) => {
      if (text.includes('INSERT INTO household_initializations')) {
        stored = {
          scope: values[0],
          household_id: values[1],
          child_id: values[2],
          husband_member_id: values[3],
          wife_member_id: values[4],
          command_key_hash: values[5],
          payload_fingerprint_ciphertext: values[6],
          created_at: values[7],
        };
        return queryResult([], 1);
      }
      if (text.includes('FROM household_initializations')) {
        return queryResult(stored === undefined ? [] : [stored], stored === undefined ? 0 : 1);
      }
      throw new Error(`Unexpected SQL in test: ${text}`);
    });
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: protector,
    });
    const initialization: HouseholdInitializationRecord = {
      scope: 'test-primary-household',
      commandKeyHash: 'a'.repeat(64),
      payloadFingerprint: 'b'.repeat(64),
      result: {
        householdId: HOUSEHOLD_ID,
        childId: opaqueId<HouseholdInitializationRecord['result']['childId']>(
          '00000000-0000-7000-8000-000000000010',
        ),
        husbandMemberId: MEMBER_ID,
        wifeMemberId: OTHER_MEMBER_ID,
      },
      createdAt: CREATED_AT,
    };

    await repository.transaction(async (transaction) => {
      await transaction.insertInitialization(initialization);
      await expect(transaction.findInitialization(initialization.scope)).resolves.toEqual(
        initialization,
      );
    });
    expect(stored?.['payload_fingerprint_ciphertext']).toBeInstanceOf(Uint8Array);
    expect(
      db.calls.flatMap((call) => call.values).filter((value) => typeof value === 'string'),
    ).not.toContain(initialization.payloadFingerprint);
    expect(
      db.calls.find(
        (call) =>
          call.text.includes('FROM household_initializations AS initialization') &&
          call.text.includes('JOIN households AS household'),
      )?.text,
    ).toContain("household.status = 'active'");
    expect(
      db.calls.find(
        (call) =>
          call.text.includes('FROM household_initializations AS initialization') &&
          call.text.includes('JOIN households AS household'),
      )?.text,
    ).toContain('FOR UPDATE OF initialization, household');

    if (stored === undefined) throw new Error('Initialization test row was not stored');
    for (const [column, substitutedId] of [
      ['child_id', '00000000-0000-7000-8000-000000000097'],
      ['husband_member_id', '00000000-0000-7000-8000-000000000098'],
      ['wife_member_id', '00000000-0000-7000-8000-000000000099'],
    ] as const) {
      const originalId = stored[column];
      stored[column] = substitutedId;
      await expect(
        repository.transaction((transaction) =>
          transaction.findInitialization(initialization.scope),
        ),
      ).rejects.toBeInstanceOf(FieldProtectionIntegrityError);
      stored[column] = originalId;
    }
  });

  it('does not replay initialization coordinates after household stop-use', async () => {
    const db = new HandlerQueryable((text) => {
      if (text.includes('SELECT household_id') && text.includes('household_initializations')) {
        return queryResult([{ household_id: HOUSEHOLD_ID }], 1);
      }
      if (text.includes("set_config('app.household_id'")) {
        return queryResult([{ household_id: HOUSEHOLD_ID }], 1);
      }
      if (text.includes('FROM household_initializations AS initialization')) {
        expect(text).toContain("household.status = 'active'");
        expect(text).toContain('FOR UPDATE OF initialization, household');
        return queryResult([], 0);
      }
      throw new Error(`Unexpected SQL in inactive initialization test: ${text}`);
    });
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: new TestFieldProtector(),
    });

    await expect(
      repository.transaction((transaction) =>
        transaction.findInitialization('test-primary-household'),
      ),
    ).rejects.toEqual(
      new HouseholdGovernanceRepositoryConflictError(
        'Household initialization is no longer active',
      ),
    );
  });

  it('maps PostgreSQL constraint conflicts to the domain repository conflict', async () => {
    const db = new HandlerQueryable(() => {
      throw Object.assign(new Error('unsafe database detail'), { code: '23505' });
    });
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: new TestFieldProtector(),
    });
    await expect(
      repository.transaction((transaction) =>
        transaction.insertHousehold({
          id: HOUSEHOLD_ID,
          status: 'active',
          createdAt: CREATED_AT,
        }),
      ),
    ).rejects.toEqual(new HouseholdGovernanceRepositoryConflictError());
  });

  it('uses household scope and optimistic version predicates for revocation writes', async () => {
    const db = new HandlerQueryable(() => queryResult([], 1));
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: new TestFieldProtector(),
    });
    await repository.transaction((transaction) =>
      transaction.saveMembership({
        householdId: HOUSEHOLD_ID,
        memberId: MEMBER_ID,
        roles: ['caregiver'],
        status: 'revoked',
        relationship: 'other_caregiver',
        version: 2,
        createdAt: CREATED_AT,
        revokedAt: new Date('2026-08-14T05:05:00.000Z'),
      }),
    );
    const scope = db.calls.find((call) => call.text.includes("set_config('app.household_id'"));
    const write = db.calls.find((call) => call.text.includes('UPDATE household_memberships'));
    expect(scope?.values).toEqual([HOUSEHOLD_ID]);
    expect(write?.text).toContain('household_id = $1');
    expect(write?.text).toContain('user_id = $2');
    expect(write?.text).toContain('version = $8');
    expect(write?.values[0]).toBe(HOUSEHOLD_ID);
    expect(write?.values[1]).toBe(MEMBER_ID);
    expect(write?.values[7]).toBe(1);
  });

  it('rejects an attempt to cross household scope inside one governance transaction', async () => {
    const db = new HandlerQueryable(() => queryResult([], 1));
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: new TestFieldProtector(),
    });

    await expect(
      repository.transaction(async (transaction) => {
        await transaction.saveMembership({
          householdId: HOUSEHOLD_ID,
          memberId: MEMBER_ID,
          roles: ['caregiver'],
          status: 'active',
          relationship: 'other_caregiver',
          version: 2,
          createdAt: CREATED_AT,
        });
        await transaction.listAudits(OTHER_HOUSEHOLD_ID);
      }),
    ).rejects.toEqual(
      new HouseholdGovernanceRepositoryConflictError(
        'Governance transaction cannot cross household scope',
      ),
    );

    expect(
      db.calls.filter((call) => call.text.includes("set_config('app.household_id'")),
    ).toHaveLength(1);
    expect(db.calls.some((call) => call.text.includes('FROM audit_events'))).toBe(false);
  });

  it('reserves the first household scope before concurrent governance operations can race it', async () => {
    const db = new HandlerQueryable(() => queryResult([], 1));
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: new TestFieldProtector(),
    });
    const membership = (householdId: HouseholdRecord['id']) => ({
      householdId,
      memberId: MEMBER_ID,
      roles: ['caregiver'] as const,
      status: 'active' as const,
      relationship: 'other_caregiver' as const,
      version: 2,
      createdAt: CREATED_AT,
    });

    const results = await repository.transaction((transaction) =>
      Promise.allSettled([
        transaction.saveMembership(membership(HOUSEHOLD_ID)),
        transaction.saveMembership(membership(OTHER_HOUSEHOLD_ID)),
      ]),
    );

    expect(results[0]).toMatchObject({ status: 'fulfilled' });
    expect(results[1]).toEqual({
      status: 'rejected',
      reason: new HouseholdGovernanceRepositoryConflictError(
        'Governance transaction cannot cross household scope',
      ),
    });
    const scopeCalls = db.calls.filter((call) =>
      call.text.includes("set_config('app.household_id'"),
    );
    const writes = db.calls.filter((call) => call.text.includes('UPDATE household_memberships'));
    expect(scopeCalls).toHaveLength(1);
    expect(scopeCalls[0]?.values).toEqual([HOUSEHOLD_ID]);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.values[0]).toBe(HOUSEHOLD_ID);
  });

  it('locks invitations and authorization coordinates before consuming credentials', async () => {
    const handoffId = '00000000-0000-7000-8000-000000000020';
    const sessionId = '00000000-0000-7000-8000-000000000021';
    const invitationId = '00000000-0000-7000-8000-000000000022';
    const db = new HandlerQueryable((text) => {
      if (
        text.includes('SELECT id, household_id') &&
        text.includes('FROM household_invitations') &&
        !text.includes('AS invitation')
      ) {
        return queryResult([{ id: invitationId, household_id: HOUSEHOLD_ID }], 1);
      }
      if (text.includes('SELECT household.id') && text.includes('FROM households AS household')) {
        return queryResult([{ id: HOUSEHOLD_ID }], 1);
      }
      if (text.includes('FROM household_invitations AS invitation')) {
        return queryResult(
          [
            {
              id: invitationId,
              household_id: HOUSEHOLD_ID,
              token_hash: 'a'.repeat(64),
              expected_roles: ['caregiver'],
              relationship: 'grandparent',
              status: 'active',
              expires_at: new Date('2026-08-14T05:10:00.000Z'),
              max_uses: 1,
              use_count: 0,
              created_by: MEMBER_ID,
              version: 1,
              created_at: CREATED_AT,
              revoked_at: null,
            },
          ],
          1,
        );
      }
      if (text.includes('SELECT id, household_id, member_id, binding_id')) {
        const id = text.includes('FROM login_handoffs') ? handoffId : sessionId;
        return queryResult(
          [{ id, household_id: HOUSEHOLD_ID, member_id: MEMBER_ID, binding_id: BINDING_ID }],
          1,
        );
      }
      if (text.includes('FROM household_memberships')) {
        return queryResult([{ user_id: MEMBER_ID }], 1);
      }
      if (text.includes('FROM channel_identities')) {
        return queryResult([{ id: BINDING_ID }], 1);
      }
      if (text.includes('FROM login_handoffs AS handoff')) {
        return queryResult(
          [
            {
              id: handoffId,
              household_id: HOUSEHOLD_ID,
              member_id: MEMBER_ID,
              binding_id: BINDING_ID,
              token_hash: 'b'.repeat(64),
              membership_version: 1,
              status: 'active',
              expires_at: new Date('2026-08-14T05:10:00.000Z'),
              created_at: CREATED_AT,
              consumed_at: null,
              revoked_at: null,
            },
          ],
          1,
        );
      }
      if (text.includes('FROM management_sessions AS session')) {
        return queryResult(
          [
            {
              id: sessionId,
              household_id: HOUSEHOLD_ID,
              member_id: MEMBER_ID,
              binding_id: BINDING_ID,
              token_hash: 'c'.repeat(64),
              csrf_token_hash: 'd'.repeat(64),
              membership_version: 1,
              status: 'active',
              expires_at: new Date('2026-08-14T05:15:00.000Z'),
              created_at: CREATED_AT,
              revoked_at: null,
            },
          ],
          1,
        );
      }
      throw new Error(`Unexpected SQL in lock test: ${text}`);
    });
    const repository = new PgHouseholdGovernanceRepository({
      transactionPort: new DirectTransactionPort(db),
      fieldProtector: new TestFieldProtector(),
    });

    await repository.transaction(async (transaction) => {
      await transaction.findInvitationByTokenHash('a'.repeat(64));
      await transaction.findLoginHandoffByTokenHash('b'.repeat(64));
      await transaction.findManagementSessionByTokenHash('c'.repeat(64));
    });

    const sql = db.calls.map((call) => call.text);
    expect(
      sql.find((statement) => statement.includes('FROM household_invitations AS invitation')),
    ).toContain('FOR UPDATE OF invitation');
    expect(
      sql.find((statement) => statement.includes('FROM household_invitations AS invitation')),
    ).toContain("household.status = 'active'");
    expect(sql.find((statement) => statement.includes('FROM login_handoffs AS handoff'))).toContain(
      'FOR UPDATE OF handoff',
    );
    expect(
      sql.find((statement) => statement.includes('FROM management_sessions AS session')),
    ).toContain('FOR UPDATE OF session');
    const handoffLocator = sql.findIndex((statement) =>
      statement.includes('FROM login_handoffs\n'),
    );
    const invitationLocator = sql.findIndex(
      (statement) =>
        statement.includes('FROM household_invitations') && !statement.includes('AS invitation'),
    );
    const householdScope = sql.findIndex((statement) =>
      statement.includes("set_config('app.household_id'"),
    );
    const invitationLock = sql.findIndex((statement) =>
      statement.includes('FROM household_invitations AS invitation'),
    );
    const householdLock = sql.findIndex((statement) => statement.includes('SELECT household.id'));
    expect(invitationLocator).toBeGreaterThanOrEqual(0);
    expect(householdScope).toBeGreaterThan(invitationLocator);
    expect(householdLock).toBeGreaterThan(householdScope);
    expect(invitationLock).toBeGreaterThan(householdLock);
    const membershipLock = sql.findIndex(
      (statement, index) =>
        index > handoffLocator && statement.includes('FROM household_memberships'),
    );
    const bindingLock = sql.findIndex(
      (statement, index) => index > membershipLock && statement.includes('FROM channel_identities'),
    );
    const handoffLock = sql.findIndex(
      (statement, index) =>
        index > bindingLock && statement.includes('FROM login_handoffs AS handoff'),
    );
    expect(handoffLocator).toBeGreaterThanOrEqual(0);
    expect(membershipLock).toBeGreaterThan(handoffLocator);
    expect(sql[membershipLock]).toContain("household.status = 'active'");
    expect(sql[membershipLock]).toContain("membership.status = 'active'");
    expect(sql[membershipLock]).toContain('FOR UPDATE OF household, membership');
    expect(bindingLock).toBeGreaterThan(membershipLock);
    expect(handoffLock).toBeGreaterThan(bindingLock);
  });
});

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];

describe.skipIf(liveDatabaseUrl === undefined)(
  'household governance repository on PostgreSQL',
  () => {
    it('persists an end-to-end lifecycle and rejects access immediately after revocation', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }
      const client = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_governance_repository_${randomBytes(8).toString('hex')}`;
      const quotedSchema = `"${schema}"`;
      await client.connect();
      try {
        await client.query(`CREATE SCHEMA ${quotedSchema}`);
        await client.query(`SET search_path TO ${quotedSchema}`);
        for (const filename of [
          '0001_trusted_text_foundation.up.sql',
          '0002_transactional_outbox.up.sql',
          '0003_household_governance.up.sql',
        ]) {
          await client.query(
            await readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8'),
          );
        }

        const repository = new PgHouseholdGovernanceRepository({
          transactionPort: new ClientTransactionPort(client),
          fieldProtector: new TestFieldProtector(),
        });
        let sequence = 1;
        let secretSequence = 1;
        const now = new Date(CREATED_AT);
        const service = new HouseholdGovernanceService({
          repository,
          initializationScope: 'live-postgres-test-household',
          now: () => new Date(now),
          idGenerator: () =>
            opaqueId<HouseholdRecord['id']>(
              `018f2b6c-7a00-7000-8000-${String(sequence++).padStart(12, '0')}`,
            ),
          secretGenerator: () =>
            `postgres_test_secret_${String(secretSequence++).padStart(32, '0')}`,
        });
        const husband = identity('husband', now);
        const wife = identity('wife', now);
        const initialized = await service.initializeHousehold({
          idempotencyKey: 'postgres-idempotency-key-0001',
          husbandIdentity: husband,
          wifeIdentity: wife,
        });
        await expect(
          service.initializeHousehold({
            idempotencyKey: 'postgres-idempotency-key-0001',
            husbandIdentity: husband,
            wifeIdentity: wife,
          }),
        ).resolves.toMatchObject({ replayed: true, householdId: initialized.householdId });

        const adminHandoff = await service.createLoginHandoff(husband);
        const admin = await service.consumeLoginHandoff(adminHandoff.handoffToken);
        const invitation = await service.createInvitation({
          sessionToken: admin.sessionToken,
          csrfToken: admin.csrfToken,
          expectedRoles: ['caregiver'],
          relationship: 'grandparent',
          expiresInSeconds: 600,
          maxUses: 1,
        });
        const caregiverIdentity = identity('caregiver', now);
        const caregiverMembership = await service.acceptInvitation({
          invitationToken: invitation.invitationToken,
          identity: caregiverIdentity,
        });
        const caregiverHandoff = await service.createLoginHandoff(caregiverIdentity);
        const caregiver = await service.consumeLoginHandoff(caregiverHandoff.handoffToken);
        await service.createLoginHandoff(caregiverIdentity);

        await service.revokeMember({
          sessionToken: admin.sessionToken,
          csrfToken: admin.csrfToken,
          memberId: caregiverMembership.memberId,
        });
        await expect(
          service.authenticateManagementSession(caregiver.sessionToken),
        ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
        await expect(service.createLoginHandoff(caregiverIdentity)).rejects.toMatchObject({
          code: 'UNAUTHENTICATED',
        });

        const accessState = await client.query<{ kind: string; status: string }>(
          `SELECT 'binding' AS kind, status
         FROM channel_identities
         WHERE household_id = $1 AND user_id = $2
         UNION ALL
         SELECT 'handoff', status
         FROM login_handoffs
         WHERE household_id = $1 AND member_id = $2
         UNION ALL
         SELECT 'session', status
         FROM management_sessions
         WHERE household_id = $1 AND member_id = $2`,
          [initialized.householdId, caregiverMembership.memberId],
        );
        expect(accessState.rows.length).toBeGreaterThanOrEqual(3);
        expect(
          accessState.rows.every((row) => row.status === 'revoked' || row.status === 'consumed'),
        ).toBe(true);
        expect(
          accessState.rows
            .filter((row) => row.kind !== 'handoff')
            .every((row) => row.status === 'revoked'),
        ).toBe(true);

        const channelColumns = await client.query<{ column_name: string }>(
          `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = 'channel_identities'`,
          [schema],
        );
        expect(channelColumns.rows.map((row) => row.column_name)).not.toContain('account_id');
      } finally {
        await client.query('ROLLBACK');
        await client.query('SET search_path TO public');
        await client.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await client.end();
      }
    });

    it('linearizes one-time handoff consumption across two database connections', async () => {
      if (liveDatabaseUrl === undefined) {
        throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
      }
      const firstClient = new Client({ connectionString: liveDatabaseUrl });
      const secondClient = new Client({ connectionString: liveDatabaseUrl });
      const schema = `pa_governance_race_${randomBytes(8).toString('hex')}`;
      const quotedSchema = `"${schema}"`;
      await Promise.all([firstClient.connect(), secondClient.connect()]);
      try {
        await firstClient.query(`CREATE SCHEMA ${quotedSchema}`);
        await Promise.all([
          firstClient.query(`SET search_path TO ${quotedSchema}`),
          secondClient.query(`SET search_path TO ${quotedSchema}`),
        ]);
        for (const filename of [
          '0001_trusted_text_foundation.up.sql',
          '0002_transactional_outbox.up.sql',
          '0003_household_governance.up.sql',
        ]) {
          await firstClient.query(
            await readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8'),
          );
        }

        const protector = new TestFieldProtector();
        let sequence = 100;
        let secretSequence = 100;
        const idGenerator = () =>
          opaqueId<HouseholdRecord['id']>(
            `018f2b6c-7a00-7000-8000-${String(sequence++).padStart(12, '0')}`,
          );
        const secretGenerator = () =>
          `postgres_race_secret_${String(secretSequence++).padStart(32, '0')}`;
        const now = new Date(CREATED_AT);
        const setupService = new HouseholdGovernanceService({
          repository: new PgHouseholdGovernanceRepository({
            transactionPort: new ClientTransactionPort(firstClient),
            fieldProtector: protector,
          }),
          initializationScope: 'live-postgres-race-household',
          now: () => new Date(now),
          idGenerator,
          secretGenerator,
        });
        const husband = identity('race-husband', now);
        await setupService.initializeHousehold({
          idempotencyKey: 'postgres-race-idempotency-key-0001',
          husbandIdentity: husband,
          wifeIdentity: identity('race-wife', now),
        });
        const handoff = await setupService.createLoginHandoff(husband);

        const barrier = new TwoPartyBarrier();
        const makeRacingService = (client: Client) =>
          new HouseholdGovernanceService({
            repository: new PgHouseholdGovernanceRepository({
              transactionPort: new BarrierClientTransactionPort(client, barrier),
              fieldProtector: protector,
            }),
            initializationScope: 'live-postgres-race-household',
            now: () => new Date(now),
            idGenerator,
            secretGenerator,
          });
        const results = await Promise.allSettled([
          makeRacingService(firstClient).consumeLoginHandoff(handoff.handoffToken),
          makeRacingService(secondClient).consumeLoginHandoff(handoff.handoffToken),
        ]);

        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        const rejected = results.find((result) => result.status === 'rejected');
        expect(rejected).toMatchObject({ status: 'rejected', reason: { code: 'UNAUTHENTICATED' } });
        const state = await firstClient.query<{ handoff_status: string; session_count: string }>(
          `SELECT handoff.status AS handoff_status,
                  count(session.id)::text AS session_count
           FROM login_handoffs AS handoff
           LEFT JOIN management_sessions AS session
             ON session.household_id = handoff.household_id
            AND session.member_id = handoff.member_id
           WHERE handoff.token_hash = $1
           GROUP BY handoff.status`,
          [hashTestSecret(handoff.handoffToken)],
        );
        expect(state.rows[0]).toEqual({ handoff_status: 'consumed', session_count: '1' });
      } finally {
        await Promise.allSettled([firstClient.query('ROLLBACK'), secondClient.query('ROLLBACK')]);
        await Promise.allSettled([
          firstClient.query('SET search_path TO public'),
          secondClient.query('SET search_path TO public'),
        ]);
        await firstClient.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
        await Promise.all([firstClient.end(), secondClient.end()]);
      }
    });
  },
);

class TestFieldProtector implements FieldProtector {
  readonly #protectedValues = new Map<string, string>();
  readonly #fingerprints = new Map<string, string>();
  #ciphertextSequence = 1;
  #fingerprintSequence = 1;

  async protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    const token = `test-ciphertext-${String(this.#ciphertextSequence++).padStart(8, '0')}`;
    this.#protectedValues.set(this.protectedKey(token, context), plaintext);
    return new TextEncoder().encode(token);
  }

  async revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    const token = new TextDecoder('utf8', { fatal: true }).decode(ciphertext);
    const value = this.#protectedValues.get(this.protectedKey(token, context));
    if (value === undefined) throw new FieldProtectionIntegrityError();
    return value;
  }

  async keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    const key = JSON.stringify([purpose, plaintext]);
    const prior = this.#fingerprints.get(key);
    if (prior !== undefined) return prior;
    const fingerprint = `test-keyed-fingerprint-${String(this.#fingerprintSequence++).padStart(8, '0')}`;
    this.#fingerprints.set(key, fingerprint);
    return fingerprint;
  }

  private protectedKey(token: string, context: FieldProtectionContext): string {
    return JSON.stringify([
      token,
      context.purpose,
      context.householdId,
      context.memberId,
      context.channel,
      context.recordId,
      context.fieldName,
      context.relatedRecordIds,
    ]);
  }
}

class HandlerQueryable implements Queryable {
  readonly calls: Array<{ readonly text: string; readonly values: readonly unknown[] }> = [];

  constructor(
    private readonly handler: (
      text: string,
      values?: readonly unknown[],
    ) => QueryResult<QueryResultRow>,
  ) {}

  async query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.calls.push({ text, values });
    if (text.includes("set_config('app.household_id'")) {
      return queryResult([{ set_config: values[0] }], 1) as QueryResult<Row>;
    }
    return this.handler(text, values) as QueryResult<Row>;
  }
}

class DirectTransactionPort implements TransactionPort {
  constructor(private readonly client: Queryable) {}

  async withTransaction<Result>(
    operation: (client: Queryable) => Promise<Result>,
  ): Promise<Result> {
    return operation(this.client);
  }
}

class ClientTransactionPort implements TransactionPort {
  constructor(private readonly client: Client) {}

  async withTransaction<Result>(
    operation: (client: Queryable) => Promise<Result>,
  ): Promise<Result> {
    await this.client.query('BEGIN');
    try {
      const result = await operation(this.client);
      await this.client.query('COMMIT');
      return result;
    } catch (error) {
      await this.client.query('ROLLBACK');
      throw error;
    }
  }
}

class TwoPartyBarrier {
  #arrivals = 0;
  readonly #ready: Promise<void>;
  #release: () => void = () => undefined;

  constructor() {
    this.#ready = new Promise<void>((resolve) => {
      this.#release = resolve;
    });
  }

  async arrive(): Promise<void> {
    this.#arrivals += 1;
    if (this.#arrivals === 2) this.#release();
    await this.#ready;
  }
}

class BarrierClientTransactionPort implements TransactionPort {
  constructor(
    private readonly client: Client,
    private readonly barrier: TwoPartyBarrier,
  ) {}

  async withTransaction<Result>(
    operation: (client: Queryable) => Promise<Result>,
  ): Promise<Result> {
    await this.client.query('BEGIN');
    try {
      await this.barrier.arrive();
      const result = await operation(this.client);
      await this.client.query('COMMIT');
      return result;
    } catch (error) {
      await this.client.query('ROLLBACK');
      throw error;
    }
  }
}

function queryResult(
  rows: readonly Record<string, unknown>[],
  rowCount: number,
): QueryResult<QueryResultRow> {
  return {
    command: '',
    rowCount,
    oid: 0,
    fields: [],
    rows: rows.map((row) => ({ ...row })),
  };
}

function opaqueId<Id extends string>(value: string): Id {
  return value as Id;
}

function bindingContext(purpose: string, fieldName: string): FieldProtectionContext {
  return {
    purpose,
    fieldName,
    recordId: BINDING_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    channel: 'mock',
  };
}

function hashTestSecret(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function identity(externalUserId: string, now: Date): VerifiedChannelIdentity {
  return {
    address: { channel: 'mock_wechat', accountId: 'synthetic-account', externalUserId },
    verifiedAt: new Date(now),
    verificationId: `verified-${externalUserId}`,
  };
}

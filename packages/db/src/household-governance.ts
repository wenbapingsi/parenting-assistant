import {
  GOVERNANCE_AUDIT_ACTIONS,
  HOUSEHOLD_RELATIONSHIPS,
  HOUSEHOLD_ROLES,
  HouseholdGovernanceRepositoryConflictError,
  type ChannelIdentityAddress,
  type ChannelIdentityBinding,
  type ChildRecord,
  type GovernanceAuditAction,
  type GovernanceAuditRecord,
  type GovernanceMembership,
  type HouseholdGovernanceRepository,
  type HouseholdGovernanceTransaction,
  type HouseholdInitializationRecord,
  type HouseholdInvitation,
  type HouseholdRecord,
  type HouseholdRelationship,
  type HouseholdRole,
  type InvitationRedemption,
  type LoginHandoff,
  type ManagementSession,
} from '@parenting-assistant/domain';

import {
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  type FieldProtectionContext,
  type FieldProtector,
} from './field-protection.js';
import { lockChannelIdentityAddress } from './channel-identity-address-lock.js';
import { requestHouseholdDeletionInTransaction } from './household-deletion.js';
import { setHouseholdScopeInTransaction, type Queryable, type TransactionPort } from './index.js';

export const CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE = 'channel-identity-address:v1';
export const INVITATION_REDEMPTION_FINGERPRINT_PURPOSE = 'invitation-redemption-identity:v1';
export const INITIALIZATION_PAYLOAD_FINGERPRINT_PROTECTION_PURPOSE =
  'household-initialization-payload-fingerprint:v1';

const ACCOUNT_ID_PROTECTION_PURPOSE = 'channel-identity-account-id:v1';
const EXTERNAL_USER_ID_PROTECTION_PURPOSE = 'channel-identity-external-user-id:v1';
const FINGERPRINT_MIN_LENGTH = 16;
const FINGERPRINT_MAX_LENGTH = 256;
const CIPHERTEXT_MAX_BYTES = 4096;

type HouseholdId = HouseholdRecord['id'];
type MemberId = GovernanceMembership['memberId'];
type BindingId = ChannelIdentityBinding['id'];
type InvitationId = HouseholdInvitation['id'];

type DateColumn = Date | string;

interface InitializationRow {
  readonly scope: string;
  readonly household_id: string;
  readonly child_id: string;
  readonly husband_member_id: string;
  readonly wife_member_id: string;
  readonly command_key_hash: string;
  readonly payload_fingerprint_ciphertext: Uint8Array;
  readonly created_at: DateColumn;
}

interface HouseholdLocatorRow {
  readonly id: string;
  readonly household_id: string;
}

interface MembershipRow {
  readonly household_id: string;
  readonly user_id: string;
  readonly roles: string[];
  readonly status: 'pending' | 'active' | 'revoked';
  readonly relationship: string;
  readonly version: number;
  readonly created_at: DateColumn;
  readonly revoked_at: DateColumn | null;
}

interface BindingRow {
  readonly id: string;
  readonly household_id: string;
  readonly user_id: string;
  readonly channel: string;
  readonly account_id_ciphertext: Uint8Array;
  readonly external_user_id_ciphertext: Uint8Array;
  readonly address_fingerprint: string;
  readonly status: 'active' | 'revoked';
  readonly version: number;
  readonly bound_at: DateColumn;
  readonly revoked_at: DateColumn | null;
}

interface CredentialLocatorRow {
  readonly id: string;
  readonly household_id: string;
  readonly member_id: string;
  readonly binding_id: string;
}

interface BindingLocatorRow {
  readonly id: string;
  readonly household_id: string;
  readonly user_id: string;
}

interface InvitationRow {
  readonly id: string;
  readonly household_id: string;
  readonly token_hash: string;
  readonly expected_roles: string[];
  readonly relationship: string;
  readonly status: 'active' | 'revoked' | 'exhausted';
  readonly expires_at: DateColumn;
  readonly max_uses: number;
  readonly use_count: number;
  readonly created_by: string;
  readonly version: number;
  readonly created_at: DateColumn;
  readonly revoked_at: DateColumn | null;
}

interface HandoffRow {
  readonly id: string;
  readonly household_id: string;
  readonly member_id: string;
  readonly binding_id: string;
  readonly token_hash: string;
  readonly membership_version: number;
  readonly status: 'active' | 'consumed' | 'revoked';
  readonly expires_at: DateColumn;
  readonly created_at: DateColumn;
  readonly consumed_at: DateColumn | null;
  readonly revoked_at: DateColumn | null;
}

interface SessionRow {
  readonly id: string;
  readonly household_id: string;
  readonly member_id: string;
  readonly binding_id: string;
  readonly token_hash: string;
  readonly csrf_token_hash: string;
  readonly membership_version: number;
  readonly status: 'active' | 'revoked';
  readonly expires_at: DateColumn;
  readonly created_at: DateColumn;
  readonly revoked_at: DateColumn | null;
}

interface AuditRow {
  readonly id: string;
  readonly household_id: string;
  readonly actor_user_id: string | null;
  readonly action: string;
  readonly object_type: string;
  readonly object_id: string;
  readonly safe_metadata: unknown;
  readonly created_at: DateColumn;
}

export type PgHouseholdGovernanceRepositoryOptions = Readonly<{
  transactionPort: TransactionPort;
  fieldProtector?: FieldProtector;
}>;

/**
 * PostgreSQL adapter for the domain household-governance repository port.
 * Every callback runs on one database transaction. Credential discovery uses
 * only token hashes or keyed fingerprints; resolved rows remain bound to their
 * authoritative household through composite joins and foreign keys.
 */
export class PgHouseholdGovernanceRepository implements HouseholdGovernanceRepository {
  readonly #transactionPort: TransactionPort;
  readonly #fieldProtector: FieldProtector;

  constructor(options: PgHouseholdGovernanceRepositoryOptions) {
    if (options.fieldProtector === undefined) {
      throw new MissingFieldProtectorError();
    }
    this.#transactionPort = options.transactionPort;
    this.#fieldProtector = options.fieldProtector;
  }

  async transaction<Result>(
    operation: (transaction: HouseholdGovernanceTransaction) => Promise<Result>,
  ): Promise<Result> {
    try {
      return await this.#transactionPort.withTransaction((client) =>
        operation(new PgHouseholdGovernanceTransaction(client, this.#fieldProtector)),
      );
    } catch (error) {
      if (error instanceof HouseholdGovernanceRepositoryConflictError) throw error;
      if (isPostgresConflict(error)) {
        throw new HouseholdGovernanceRepositoryConflictError();
      }
      throw error;
    }
  }
}

class PgHouseholdGovernanceTransaction implements HouseholdGovernanceTransaction {
  #householdScope: Readonly<{ householdId: string; ready: Promise<string> }> | undefined;

  constructor(
    private readonly db: Queryable,
    private readonly protector: FieldProtector,
  ) {}

  async findInitialization(scope: string): Promise<HouseholdInitializationRecord | undefined> {
    const located = await this.db.query<{ readonly household_id: string }>(
      `SELECT household_id
       FROM household_initializations
       WHERE scope = $1`,
      [scope],
    );
    const locator = located.rows[0];
    if (locator === undefined) return undefined;
    await this.scopeHousehold(locator.household_id);
    const result = await this.db.query<InitializationRow>(
      `SELECT initialization.scope,
              initialization.household_id,
              initialization.child_id,
              initialization.husband_member_id,
              initialization.wife_member_id,
              initialization.command_key_hash,
              initialization.payload_fingerprint_ciphertext,
              initialization.created_at
       FROM household_initializations AS initialization
       JOIN households AS household
         ON household.id = initialization.household_id
       WHERE initialization.scope = $1
         AND initialization.household_id = $2
         AND initialization.household_id = household.id
         AND household.status = 'active'
       FOR UPDATE OF initialization, household`,
      [scope, locator.household_id],
    );
    const row = result.rows[0];
    if (row === undefined) {
      throw new HouseholdGovernanceRepositoryConflictError(
        'Household initialization is no longer active',
      );
    }
    return this.mapInitialization(row);
  }

  async insertInitialization(record: HouseholdInitializationRecord): Promise<void> {
    await this.scopeHousehold(record.result.householdId);
    const payloadFingerprintCiphertext = validCiphertext(
      await this.protector.protectString(
        record.payloadFingerprint,
        initializationFieldContext(record.scope, record.result),
      ),
    );
    await expectOne(
      this.db.query(
        `INSERT INTO household_initializations
          (scope, household_id, child_id, husband_member_id, wife_member_id,
           command_key_hash, payload_fingerprint_ciphertext, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          record.scope,
          record.result.householdId,
          record.result.childId,
          record.result.husbandMemberId,
          record.result.wifeMemberId,
          record.commandKeyHash,
          Buffer.from(payloadFingerprintCiphertext),
          record.createdAt,
        ],
      ),
      'Initialization scope already exists',
    );
  }

  async insertHousehold(record: HouseholdRecord): Promise<void> {
    await this.scopeHousehold(record.id);
    await expectOne(
      this.db.query(
        `INSERT INTO households (id, status, created_at, updated_at)
         VALUES ($1, $2, $3, $3)`,
        [record.id, record.status, record.createdAt],
      ),
      'Household ID already exists',
    );
  }

  async requestHouseholdDeletion(input: {
    requestId: HouseholdRecord['id'];
    householdId: HouseholdRecord['id'];
    requestedByMemberId: HouseholdRecord['id'];
  }) {
    await this.scopeHousehold(input.householdId);
    return requestHouseholdDeletionInTransaction(this.db, input);
  }

  async insertChild(record: ChildRecord): Promise<void> {
    await this.scopeHousehold(record.householdId);
    await expectOne(
      this.db.query(
        `INSERT INTO children (id, household_id, status, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $4)`,
        [record.id, record.householdId, record.status, record.createdAt],
      ),
      'Child ID already exists',
    );
  }

  async findMembership(
    householdId: HouseholdId,
    memberId: MemberId,
  ): Promise<GovernanceMembership | undefined> {
    await this.scopeHousehold(householdId);
    const result = await this.db.query<MembershipRow>(
      `SELECT household_id, user_id, roles, status, relationship, version,
              created_at, revoked_at
       FROM household_memberships
       WHERE household_id = $1 AND user_id = $2
       FOR UPDATE`,
      [householdId, memberId],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : mapMembership(row);
  }

  async insertMembership(record: GovernanceMembership): Promise<void> {
    await this.scopeHousehold(record.householdId);
    await expectOne(
      this.db.query(`INSERT INTO users (id, created_at) VALUES ($1, $2)`, [
        record.memberId,
        record.createdAt,
      ]),
      'Member ID already exists',
    );
    await expectOne(
      this.db.query(
        `INSERT INTO household_memberships
          (id, household_id, user_id, roles, status, relationship, version,
           revoked_at, created_at, updated_at)
         VALUES ($1, $2, $1, $3, $4, $5, $6, $7, $8, $8)`,
        [
          record.memberId,
          record.householdId,
          [...record.roles],
          record.status,
          record.relationship,
          record.version,
          record.revokedAt ?? null,
          record.createdAt,
        ],
      ),
      'Membership already exists',
    );
  }

  async saveMembership(record: GovernanceMembership): Promise<void> {
    await this.scopeHousehold(record.householdId);
    const expectedVersion = record.version - 1;
    await expectOne(
      this.db.query(
        `UPDATE household_memberships
         SET roles = $3,
             status = $4,
             relationship = $5,
             version = $6,
             revoked_at = $7,
             updated_at = clock_timestamp()
         WHERE household_id = $1
           AND user_id = $2
           AND version = $8`,
        [
          record.householdId,
          record.memberId,
          [...record.roles],
          record.status,
          record.relationship,
          record.version,
          record.revokedAt ?? null,
          expectedVersion,
        ],
      ),
      'Optimistic membership version mismatch',
    );
  }

  async findBindingByAddress(
    address: ChannelIdentityAddress,
  ): Promise<ChannelIdentityBinding | undefined> {
    const fingerprint = await this.addressFingerprint(address);
    const located = await this.db.query<BindingLocatorRow>(
      `SELECT id, household_id, user_id
       FROM channel_identities
       WHERE channel = $1 AND address_fingerprint = $2`,
      [address.channel, fingerprint],
    );
    const locator = located.rows[0];
    if (locator === undefined) return undefined;
    await this.scopeHousehold(locator.household_id);
    if (!(await this.lockMembership(locator.household_id, locator.user_id))) return undefined;
    const result = await this.db.query<BindingRow>(
      `${bindingSelect()}
       WHERE identity.household_id = $1
         AND identity.id = $2
         AND identity.user_id = $3
         AND identity.channel = $4
         AND identity.address_fingerprint = $5
         AND identity.household_id = membership.household_id
       FOR UPDATE OF identity`,
      [locator.household_id, locator.id, locator.user_id, address.channel, fingerprint],
    );
    const row = result.rows[0];
    if (row === undefined) return undefined;
    const binding = await this.mapBinding(row);
    if (!sameAddress(binding.address, address)) {
      throw new FieldProtectionIntegrityError();
    }
    return binding;
  }

  async findBindingById(bindingId: BindingId): Promise<ChannelIdentityBinding | undefined> {
    const located = await this.db.query<BindingLocatorRow>(
      `SELECT id, household_id, user_id
       FROM channel_identities
       WHERE id = $1`,
      [bindingId],
    );
    const locator = located.rows[0];
    if (locator === undefined) return undefined;
    await this.scopeHousehold(locator.household_id);
    if (!(await this.lockMembership(locator.household_id, locator.user_id))) return undefined;
    const result = await this.db.query<BindingRow>(
      `${bindingSelect()}
       WHERE identity.household_id = $1
         AND identity.id = $2
         AND identity.user_id = $3
         AND identity.household_id = membership.household_id
       FOR UPDATE OF identity`,
      [locator.household_id, locator.id, locator.user_id],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : this.mapBinding(row);
  }

  async insertBinding(record: ChannelIdentityBinding): Promise<void> {
    await this.scopeHousehold(record.householdId);
    const fingerprint = await this.addressFingerprint(record.address);
    const accountCiphertext = await this.protectAddressPart(
      record.address.accountId,
      ACCOUNT_ID_PROTECTION_PURPOSE,
      'accountId',
      record,
    );
    const externalUserCiphertext = await this.protectAddressPart(
      record.address.externalUserId,
      EXTERNAL_USER_ID_PROTECTION_PURPOSE,
      'externalUserId',
      record,
    );
    await lockChannelIdentityAddress(this.db, record.address.channel, fingerprint);
    await expectOne(
      this.db.query(
        `INSERT INTO channel_identities
          (id, household_id, user_id, channel, account_id_ciphertext,
           external_user_id_ciphertext, address_fingerprint, status, version,
           bound_at, revoked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          record.id,
          record.householdId,
          record.memberId,
          record.address.channel,
          Buffer.from(accountCiphertext),
          Buffer.from(externalUserCiphertext),
          fingerprint,
          record.status,
          record.version,
          record.createdAt,
          record.revokedAt ?? null,
        ],
      ),
      'Channel identity already exists',
    );
  }

  async saveBinding(record: ChannelIdentityBinding): Promise<void> {
    await this.scopeHousehold(record.householdId);
    const fingerprint = await this.addressFingerprint(record.address);
    await lockChannelIdentityAddress(this.db, record.address.channel, fingerprint);
    await expectOne(
      this.db.query(
        `UPDATE channel_identities
         SET status = $5,
             version = $6,
             revoked_at = $7
         WHERE household_id = $1
           AND id = $2
           AND user_id = $3
           AND address_fingerprint = $4
           AND version = $8`,
        [
          record.householdId,
          record.id,
          record.memberId,
          fingerprint,
          record.status,
          record.version,
          record.revokedAt ?? null,
          record.version - 1,
        ],
      ),
      'Optimistic binding version mismatch',
    );
  }

  async listBindingsForMember(
    householdId: HouseholdId,
    memberId: MemberId,
  ): Promise<readonly ChannelIdentityBinding[]> {
    await this.scopeHousehold(householdId);
    const result = await this.db.query<BindingRow>(
      `${bindingSelect()}
       WHERE identity.household_id = $1
         AND identity.user_id = $2
         AND identity.household_id = membership.household_id
       ORDER BY identity.bound_at, identity.id
       FOR UPDATE OF identity`,
      [householdId, memberId],
    );
    return Promise.all(result.rows.map((row) => this.mapBinding(row)));
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<HouseholdInvitation | undefined> {
    const located = await this.db.query<HouseholdLocatorRow>(
      `SELECT id, household_id
       FROM household_invitations
       WHERE token_hash = $1`,
      [tokenHash],
    );
    const locator = located.rows[0];
    if (locator === undefined) return undefined;
    await this.scopeHousehold(locator.household_id);
    const activeHousehold = await this.db.query(
      `SELECT household.id
       FROM households AS household
       WHERE household.id = $1
         AND household.status = 'active'
       FOR UPDATE OF household`,
      [locator.household_id],
    );
    if (activeHousehold.rowCount !== 1) return undefined;
    const result = await this.db.query<InvitationRow>(
      `${invitationSelect()}
       JOIN households AS household ON household.id = invitation.household_id
       WHERE invitation.token_hash = $1
         AND invitation.household_id = $2
         AND invitation.id = $3
         AND invitation.household_id = household.id
         AND household.status = 'active'
       FOR UPDATE OF invitation`,
      [tokenHash, locator.household_id, locator.id],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : mapInvitation(row);
  }

  async findInvitationById(
    householdId: HouseholdId,
    invitationId: InvitationId,
  ): Promise<HouseholdInvitation | undefined> {
    await this.scopeHousehold(householdId);
    const result = await this.db.query<InvitationRow>(
      `${invitationSelect()}
       WHERE invitation.household_id = $1 AND invitation.id = $2
       FOR UPDATE OF invitation`,
      [householdId, invitationId],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : mapInvitation(row);
  }

  async insertInvitation(record: HouseholdInvitation): Promise<void> {
    await this.scopeHousehold(record.householdId);
    await expectOne(
      this.db.query(
        `INSERT INTO household_invitations
          (id, household_id, token_hash, expected_roles, relationship, status,
           expires_at, max_uses, use_count, created_by, version, created_at, revoked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          record.id,
          record.householdId,
          record.tokenHash,
          [...record.expectedRoles],
          record.relationship,
          record.status,
          record.expiresAt,
          record.maxUses,
          record.useCount,
          record.createdBy,
          record.version,
          record.createdAt,
          record.revokedAt ?? null,
        ],
      ),
      'Invitation already exists',
    );
  }

  async saveInvitation(record: HouseholdInvitation): Promise<void> {
    await this.scopeHousehold(record.householdId);
    await expectOne(
      this.db.query(
        `UPDATE household_invitations
         SET status = $4,
             use_count = $5,
             version = $6,
             revoked_at = $7
         WHERE household_id = $1
           AND id = $2
           AND token_hash = $3
           AND expected_roles = $8
           AND relationship = $9
           AND expires_at = $10
           AND max_uses = $11
           AND created_by = $12
           AND version = $13`,
        [
          record.householdId,
          record.id,
          record.tokenHash,
          record.status,
          record.useCount,
          record.version,
          record.revokedAt ?? null,
          [...record.expectedRoles],
          record.relationship,
          record.expiresAt,
          record.maxUses,
          record.createdBy,
          record.version - 1,
        ],
      ),
      'Optimistic invitation version mismatch',
    );
  }

  async hasInvitationRedemption(
    invitationId: InvitationId,
    identityFingerprint: string,
  ): Promise<boolean> {
    const householdId = await this.requireHouseholdScope();
    const fingerprint = await this.redemptionFingerprint(identityFingerprint);
    const result = await this.db.query<{ readonly found: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM invitation_redemptions AS redemption
         JOIN household_invitations AS invitation
           ON invitation.household_id = redemption.household_id
          AND invitation.id = redemption.invitation_id
         WHERE invitation.id = $1
           AND invitation.household_id = $2
           AND redemption.household_id = invitation.household_id
           AND redemption.identity_fingerprint = $3
       ) AS found`,
      [invitationId, householdId, fingerprint],
    );
    return result.rows[0]?.found === true;
  }

  async insertInvitationRedemption(record: InvitationRedemption): Promise<void> {
    await this.scopeHousehold(record.householdId);
    const fingerprint = await this.redemptionFingerprint(record.identityFingerprint);
    await expectOne(
      this.db.query(
        `INSERT INTO invitation_redemptions
          (id, invitation_id, household_id, member_id, identity_fingerprint, redeemed_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          record.id,
          record.invitationId,
          record.householdId,
          record.memberId,
          fingerprint,
          record.redeemedAt,
        ],
      ),
      'Invitation was already redeemed by this identity',
    );
  }

  async findLoginHandoffByTokenHash(tokenHash: string): Promise<LoginHandoff | undefined> {
    const located = await this.db.query<CredentialLocatorRow>(
      `SELECT id, household_id, member_id, binding_id
       FROM login_handoffs
       WHERE token_hash = $1`,
      [tokenHash],
    );
    const locator = located.rows[0];
    if (locator === undefined) return undefined;
    await this.scopeHousehold(locator.household_id);
    if (!(await this.lockAuthorizationCoordinates(locator))) return undefined;
    const result = await this.db.query<HandoffRow>(
      `${handoffSelect()}
       WHERE handoff.household_id = $1
         AND handoff.id = $2
         AND handoff.member_id = $3
         AND handoff.binding_id = $4
         AND handoff.token_hash = $5
       FOR UPDATE OF handoff`,
      [locator.household_id, locator.id, locator.member_id, locator.binding_id, tokenHash],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : mapHandoff(row);
  }

  async insertLoginHandoff(record: LoginHandoff): Promise<void> {
    await this.scopeHousehold(record.householdId);
    await expectOne(
      this.db.query(
        `INSERT INTO login_handoffs
          (id, household_id, member_id, binding_id, token_hash, membership_version,
           status, expires_at, created_at, consumed_at, revoked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          record.id,
          record.householdId,
          record.memberId,
          record.bindingId,
          record.tokenHash,
          record.membershipVersion,
          record.status,
          record.expiresAt,
          record.createdAt,
          record.consumedAt ?? null,
          record.revokedAt ?? null,
        ],
      ),
      'Login handoff already exists',
    );
  }

  async saveLoginHandoff(record: LoginHandoff): Promise<void> {
    await this.scopeHousehold(record.householdId);
    await expectOne(
      this.db.query(
        `UPDATE login_handoffs
         SET status = $6,
             consumed_at = $7,
             revoked_at = $8
         WHERE household_id = $1
           AND id = $2
           AND member_id = $3
           AND binding_id = $4
           AND token_hash = $5
           AND membership_version = $9
           AND expires_at = $10
           AND status = 'active'`,
        [
          record.householdId,
          record.id,
          record.memberId,
          record.bindingId,
          record.tokenHash,
          record.status,
          record.consumedAt ?? null,
          record.revokedAt ?? null,
          record.membershipVersion,
          record.expiresAt,
        ],
      ),
      'Login handoff state changed concurrently',
    );
  }

  async listLoginHandoffsForMember(
    householdId: HouseholdId,
    memberId: MemberId,
  ): Promise<readonly LoginHandoff[]> {
    await this.scopeHousehold(householdId);
    const result = await this.db.query<HandoffRow>(
      `${handoffSelect()}
       WHERE handoff.household_id = $1 AND handoff.member_id = $2
       ORDER BY handoff.created_at, handoff.id
       FOR UPDATE OF handoff`,
      [householdId, memberId],
    );
    return result.rows.map(mapHandoff);
  }

  async findManagementSessionByTokenHash(
    tokenHash: string,
  ): Promise<ManagementSession | undefined> {
    const located = await this.db.query<CredentialLocatorRow>(
      `SELECT id, household_id, member_id, binding_id
       FROM management_sessions
       WHERE token_hash = $1`,
      [tokenHash],
    );
    const locator = located.rows[0];
    if (locator === undefined) return undefined;
    await this.scopeHousehold(locator.household_id);
    if (!(await this.lockAuthorizationCoordinates(locator))) return undefined;
    const result = await this.db.query<SessionRow>(
      `${sessionSelect()}
       WHERE session.household_id = $1
         AND session.id = $2
         AND session.member_id = $3
         AND session.binding_id = $4
         AND session.token_hash = $5
       FOR UPDATE OF session`,
      [locator.household_id, locator.id, locator.member_id, locator.binding_id, tokenHash],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : mapSession(row);
  }

  async insertManagementSession(record: ManagementSession): Promise<void> {
    await this.scopeHousehold(record.householdId);
    await expectOne(
      this.db.query(
        `INSERT INTO management_sessions
          (id, household_id, member_id, binding_id, token_hash, csrf_token_hash,
           membership_version, status, expires_at, created_at, revoked_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          record.id,
          record.householdId,
          record.memberId,
          record.bindingId,
          record.tokenHash,
          record.csrfTokenHash,
          record.membershipVersion,
          record.status,
          record.expiresAt,
          record.createdAt,
          record.revokedAt ?? null,
        ],
      ),
      'Management session already exists',
    );
  }

  async saveManagementSession(record: ManagementSession): Promise<void> {
    await this.scopeHousehold(record.householdId);
    await expectOne(
      this.db.query(
        `UPDATE management_sessions
         SET status = $6,
             revoked_at = $7
         WHERE household_id = $1
           AND id = $2
           AND member_id = $3
           AND binding_id = $4
           AND token_hash = $5
           AND membership_version = $8
           AND expires_at = $9
           AND status = 'active'`,
        [
          record.householdId,
          record.id,
          record.memberId,
          record.bindingId,
          record.tokenHash,
          record.status,
          record.revokedAt ?? null,
          record.membershipVersion,
          record.expiresAt,
        ],
      ),
      'Management session state changed concurrently',
    );
  }

  async listManagementSessionsForMember(
    householdId: HouseholdId,
    memberId: MemberId,
  ): Promise<readonly ManagementSession[]> {
    await this.scopeHousehold(householdId);
    const result = await this.db.query<SessionRow>(
      `${sessionSelect()}
       WHERE session.household_id = $1 AND session.member_id = $2
       ORDER BY session.created_at, session.id
       FOR UPDATE OF session`,
      [householdId, memberId],
    );
    return result.rows.map(mapSession);
  }

  async insertAudit(record: GovernanceAuditRecord): Promise<void> {
    await this.scopeHousehold(record.householdId);
    await expectOne(
      this.db.query(
        `INSERT INTO audit_events
          (id, household_id, actor_user_id, action, object_type, object_id,
           result, safe_metadata, correlation_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'accepted', $7::jsonb, $1, $8)`,
        [
          record.id,
          record.householdId,
          record.actorMemberId ?? null,
          record.action,
          record.objectType,
          record.objectId,
          JSON.stringify(record.metadata),
          record.occurredAt,
        ],
      ),
      'Governance audit ID already exists',
    );
  }

  async listAudits(householdId: HouseholdId): Promise<readonly GovernanceAuditRecord[]> {
    await this.scopeHousehold(householdId);
    const result = await this.db.query<AuditRow>(
      `SELECT id, household_id, actor_user_id, action, object_type, object_id,
              safe_metadata, created_at
       FROM audit_events
       WHERE household_id = $1
         AND action = ANY($2::text[])
       ORDER BY created_at, id`,
      [householdId, [...GOVERNANCE_AUDIT_ACTIONS]],
    );
    return result.rows.map(mapAudit);
  }

  private async scopeHousehold(householdId: string): Promise<void> {
    const existing = this.#householdScope;
    if (existing !== undefined) {
      if (existing.householdId !== householdId) {
        throw new HouseholdGovernanceRepositoryConflictError(
          'Governance transaction cannot cross household scope',
        );
      }
      await existing.ready;
      return;
    }
    // Reserve the household synchronously before yielding to the scope SQL.
    // Concurrent first operations for another household must never enqueue a
    // second set_config on the same PostgreSQL transaction.
    const ready = setHouseholdScopeInTransaction(this.db, householdId);
    this.#householdScope = Object.freeze({ householdId, ready });
    await ready;
  }

  private async requireHouseholdScope(): Promise<string> {
    const scope = this.#householdScope;
    if (scope === undefined) {
      throw new HouseholdGovernanceRepositoryConflictError(
        'Governance transaction requires a resolved household scope',
      );
    }
    await scope.ready;
    return scope.householdId;
  }

  private async lockMembership(householdId: string, memberId: string): Promise<boolean> {
    const locked = await this.db.query(
      `SELECT membership.user_id
       FROM household_memberships AS membership
       JOIN households AS household
         ON household.id = membership.household_id
       WHERE membership.household_id = $1
         AND membership.user_id = $2
         AND household.status = 'active'
         AND membership.status = 'active'
       FOR UPDATE OF household, membership`,
      [householdId, memberId],
    );
    return locked.rowCount === 1;
  }

  private async lockAuthorizationCoordinates(locator: CredentialLocatorRow): Promise<boolean> {
    if (!(await this.lockMembership(locator.household_id, locator.member_id))) return false;
    const lockedBinding = await this.db.query(
      `SELECT id
       FROM channel_identities
       WHERE household_id = $1 AND id = $2 AND user_id = $3
       FOR UPDATE`,
      [locator.household_id, locator.binding_id, locator.member_id],
    );
    return lockedBinding.rowCount === 1;
  }

  private async mapInitialization(row: InitializationRow): Promise<HouseholdInitializationRecord> {
    const payloadFingerprint = await this.protector.revealString(
      validCiphertext(row.payload_fingerprint_ciphertext),
      initializationFieldContext(row.scope, {
        householdId: asHouseholdId(row.household_id),
        childId: row.child_id as HouseholdInitializationRecord['result']['childId'],
        husbandMemberId: asMemberId(row.husband_member_id),
        wifeMemberId: asMemberId(row.wife_member_id),
      }),
    );
    return mapInitialization(row, validPayloadFingerprint(payloadFingerprint));
  }

  private async addressFingerprint(address: ChannelIdentityAddress): Promise<string> {
    const fingerprint = await this.protector.keyedFingerprint(
      canonicalizeChannelIdentityAddress(address),
      CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
    );
    return validFingerprint(fingerprint);
  }

  private async redemptionFingerprint(identityFingerprint: string): Promise<string> {
    const fingerprint = await this.protector.keyedFingerprint(
      identityFingerprint,
      INVITATION_REDEMPTION_FINGERPRINT_PURPOSE,
    );
    return validFingerprint(fingerprint);
  }

  private async protectAddressPart(
    plaintext: string,
    purpose: string,
    fieldName: string,
    record: ChannelIdentityBinding,
  ): Promise<Uint8Array> {
    const ciphertext = await this.protector.protectString(
      plaintext,
      bindingFieldContext(purpose, fieldName, record),
    );
    return validCiphertext(ciphertext);
  }

  private async mapBinding(row: BindingRow): Promise<ChannelIdentityBinding> {
    const contextBase = {
      recordId: row.id,
      householdId: row.household_id,
      memberId: row.user_id,
      channel: row.channel,
    };
    const accountId = await this.protector.revealString(
      validCiphertext(row.account_id_ciphertext),
      { ...contextBase, purpose: ACCOUNT_ID_PROTECTION_PURPOSE, fieldName: 'accountId' },
    );
    const externalUserId = await this.protector.revealString(
      validCiphertext(row.external_user_id_ciphertext),
      {
        ...contextBase,
        purpose: EXTERNAL_USER_ID_PROTECTION_PURPOSE,
        fieldName: 'externalUserId',
      },
    );
    const address = validStoredAddress({ channel: row.channel, accountId, externalUserId });
    const fingerprint = await this.addressFingerprint(address);
    if (fingerprint !== row.address_fingerprint) {
      throw new FieldProtectionIntegrityError();
    }
    return {
      id: asBindingId(row.id),
      householdId: asHouseholdId(row.household_id),
      memberId: asMemberId(row.user_id),
      address,
      status: row.status,
      version: positiveVersion(row.version),
      createdAt: asDate(row.bound_at),
      ...(row.revoked_at === null ? {} : { revokedAt: asDate(row.revoked_at) }),
    };
  }
}

export function canonicalizeChannelIdentityAddress(address: ChannelIdentityAddress): string {
  return JSON.stringify([address.channel, address.accountId, address.externalUserId]);
}

function bindingSelect(): string {
  return `SELECT identity.id,
                 identity.household_id,
                 identity.user_id,
                 identity.channel,
                 identity.account_id_ciphertext,
                 identity.external_user_id_ciphertext,
                 identity.address_fingerprint,
                 identity.status,
                 identity.version,
                 identity.bound_at,
                 identity.revoked_at
          FROM channel_identities AS identity
          JOIN household_memberships AS membership
            ON membership.household_id = identity.household_id
           AND membership.user_id = identity.user_id`;
}

function invitationSelect(): string {
  return `SELECT invitation.id,
                 invitation.household_id,
                 invitation.token_hash,
                 invitation.expected_roles,
                 invitation.relationship,
                 invitation.status,
                 invitation.expires_at,
                 invitation.max_uses,
                 invitation.use_count,
                 invitation.created_by,
                 invitation.version,
                 invitation.created_at,
                 invitation.revoked_at
          FROM household_invitations AS invitation`;
}

function handoffSelect(): string {
  return `SELECT handoff.id,
                 handoff.household_id,
                 handoff.member_id,
                 handoff.binding_id,
                 handoff.token_hash,
                 handoff.membership_version,
                 handoff.status,
                 handoff.expires_at,
                 handoff.created_at,
                 handoff.consumed_at,
                 handoff.revoked_at
          FROM login_handoffs AS handoff`;
}

function sessionSelect(): string {
  return `SELECT session.id,
                 session.household_id,
                 session.member_id,
                 session.binding_id,
                 session.token_hash,
                 session.csrf_token_hash,
                 session.membership_version,
                 session.status,
                 session.expires_at,
                 session.created_at,
                 session.revoked_at
          FROM management_sessions AS session`;
}

function mapInitialization(
  row: InitializationRow,
  payloadFingerprint: string,
): HouseholdInitializationRecord {
  return {
    scope: row.scope,
    commandKeyHash: row.command_key_hash,
    payloadFingerprint,
    result: {
      householdId: asHouseholdId(row.household_id),
      childId: row.child_id as HouseholdInitializationRecord['result']['childId'],
      husbandMemberId: asMemberId(row.husband_member_id),
      wifeMemberId: asMemberId(row.wife_member_id),
    },
    createdAt: asDate(row.created_at),
  };
}

function mapMembership(row: MembershipRow): GovernanceMembership {
  return {
    householdId: asHouseholdId(row.household_id),
    memberId: asMemberId(row.user_id),
    roles: validRoles(row.roles),
    status: row.status,
    relationship: validRelationship(row.relationship),
    version: positiveVersion(row.version),
    createdAt: asDate(row.created_at),
    ...(row.revoked_at === null ? {} : { revokedAt: asDate(row.revoked_at) }),
  };
}

function mapInvitation(row: InvitationRow): HouseholdInvitation {
  return {
    id: asInvitationId(row.id),
    householdId: asHouseholdId(row.household_id),
    tokenHash: row.token_hash,
    expectedRoles: validRoles(row.expected_roles),
    relationship: validRelationship(row.relationship),
    status: row.status,
    expiresAt: asDate(row.expires_at),
    maxUses: row.max_uses,
    useCount: row.use_count,
    createdBy: asMemberId(row.created_by),
    version: positiveVersion(row.version),
    createdAt: asDate(row.created_at),
    ...(row.revoked_at === null ? {} : { revokedAt: asDate(row.revoked_at) }),
  };
}

function mapHandoff(row: HandoffRow): LoginHandoff {
  return {
    id: row.id as LoginHandoff['id'],
    householdId: asHouseholdId(row.household_id),
    memberId: asMemberId(row.member_id),
    bindingId: asBindingId(row.binding_id),
    tokenHash: row.token_hash,
    membershipVersion: positiveVersion(row.membership_version),
    status: row.status,
    expiresAt: asDate(row.expires_at),
    createdAt: asDate(row.created_at),
    ...(row.consumed_at === null ? {} : { consumedAt: asDate(row.consumed_at) }),
    ...(row.revoked_at === null ? {} : { revokedAt: asDate(row.revoked_at) }),
  };
}

function mapSession(row: SessionRow): ManagementSession {
  return {
    id: row.id as ManagementSession['id'],
    householdId: asHouseholdId(row.household_id),
    memberId: asMemberId(row.member_id),
    bindingId: asBindingId(row.binding_id),
    tokenHash: row.token_hash,
    csrfTokenHash: row.csrf_token_hash,
    membershipVersion: positiveVersion(row.membership_version),
    status: row.status,
    expiresAt: asDate(row.expires_at),
    createdAt: asDate(row.created_at),
    ...(row.revoked_at === null ? {} : { revokedAt: asDate(row.revoked_at) }),
  };
}

function mapAudit(row: AuditRow): GovernanceAuditRecord {
  if (!GOVERNANCE_AUDIT_ACTIONS.includes(row.action as GovernanceAuditAction)) {
    throw new TypeError('Stored governance audit action is invalid');
  }
  if (
    !['household', 'household_deletion_request', 'invitation', 'membership', 'session'].includes(
      row.object_type,
    )
  ) {
    throw new TypeError('Stored governance audit object type is invalid');
  }
  return {
    id: row.id as GovernanceAuditRecord['id'],
    householdId: asHouseholdId(row.household_id),
    ...(row.actor_user_id === null ? {} : { actorMemberId: asMemberId(row.actor_user_id) }),
    action: row.action as GovernanceAuditAction,
    objectType: row.object_type as GovernanceAuditRecord['objectType'],
    objectId: row.object_id as GovernanceAuditRecord['objectId'],
    occurredAt: asDate(row.created_at),
    metadata: validAuditMetadata(row.safe_metadata),
  };
}

function validRoles(roles: readonly string[]): readonly HouseholdRole[] {
  if (
    roles.length === 0 ||
    new Set(roles).size !== roles.length ||
    roles.some((role) => !HOUSEHOLD_ROLES.includes(role as HouseholdRole))
  ) {
    throw new TypeError('Stored household roles are invalid');
  }
  return [...roles] as HouseholdRole[];
}

function validStoredAddress(address: ChannelIdentityAddress): ChannelIdentityAddress {
  if (!/^[a-z][a-z0-9_-]{0,63}$/u.test(address.channel)) {
    throw new FieldProtectionIntegrityError();
  }
  for (const value of [address.accountId, address.externalUserId]) {
    if (value.length < 1 || value.length > 256 || value.trim() !== value) {
      throw new FieldProtectionIntegrityError();
    }
  }
  return { ...address };
}

function validRelationship(value: string): HouseholdRelationship {
  if (!HOUSEHOLD_RELATIONSHIPS.includes(value as HouseholdRelationship)) {
    throw new TypeError('Stored household relationship is invalid');
  }
  return value as HouseholdRelationship;
}

function validAuditMetadata(value: unknown): Readonly<Record<string, string | number | boolean>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Stored governance audit metadata is invalid');
  }
  const metadata: Record<string, string | number | boolean> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean') {
      throw new TypeError('Stored governance audit metadata is invalid');
    }
    metadata[key] = item;
  }
  return metadata;
}

async function expectOne(
  operation: ReturnType<Queryable['query']>,
  conflictMessage: string,
): Promise<void> {
  const result = await operation;
  if (result.rowCount !== 1) {
    throw new HouseholdGovernanceRepositoryConflictError(conflictMessage);
  }
}

function bindingFieldContext(
  purpose: string,
  fieldName: string,
  record: ChannelIdentityBinding,
): FieldProtectionContext {
  return {
    purpose,
    fieldName,
    recordId: record.id,
    householdId: record.householdId,
    memberId: record.memberId,
    channel: record.address.channel,
  };
}

function initializationFieldContext(
  scope: string,
  result: HouseholdInitializationRecord['result'],
): FieldProtectionContext {
  return {
    purpose: INITIALIZATION_PAYLOAD_FINGERPRINT_PROTECTION_PURPOSE,
    fieldName: 'payloadFingerprint',
    recordId: scope,
    householdId: result.householdId,
    relatedRecordIds: [result.childId, result.husbandMemberId, result.wifeMemberId],
  };
}

function validPayloadFingerprint(value: string): string {
  if (!/^[0-9a-f]{64}$/u.test(value)) {
    throw new FieldProtectionIntegrityError();
  }
  return value;
}

function validFingerprint(value: string): string {
  if (
    typeof value !== 'string' ||
    value.length < FINGERPRINT_MIN_LENGTH ||
    value.length > FINGERPRINT_MAX_LENGTH ||
    /[\p{Cc}\p{Cf}]/u.test(value)
  ) {
    throw new FieldProtectionIntegrityError();
  }
  return value;
}

function validCiphertext(value: Uint8Array): Uint8Array {
  if (
    !(value instanceof Uint8Array) ||
    value.byteLength < 1 ||
    value.byteLength > CIPHERTEXT_MAX_BYTES
  ) {
    throw new FieldProtectionIntegrityError();
  }
  return value;
}

function asDate(value: DateColumn): Date {
  const result = value instanceof Date ? new Date(value.valueOf()) : new Date(value);
  if (!Number.isFinite(result.valueOf())) throw new TypeError('Stored UTC timestamp is invalid');
  return result;
}

function positiveVersion(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError('Stored optimistic version is invalid');
  }
  return value;
}

function asHouseholdId(value: string): HouseholdId {
  return value as HouseholdId;
}

function asMemberId(value: string): MemberId {
  return value as MemberId;
}

function asBindingId(value: string): BindingId {
  return value as BindingId;
}

function asInvitationId(value: string): InvitationId {
  return value as InvitationId;
}

function sameAddress(left: ChannelIdentityAddress, right: ChannelIdentityAddress): boolean {
  return (
    left.channel === right.channel &&
    left.accountId === right.accountId &&
    left.externalUserId === right.externalUserId
  );
}

function isPostgresConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  const code = (error as { readonly code?: unknown }).code;
  return (
    typeof code === 'string' && (code.startsWith('23') || code === '40001' || code === '40P01')
  );
}

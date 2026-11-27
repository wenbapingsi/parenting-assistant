import type { FamilyMemberRole } from '@parenting-assistant/domain';
import type { PrincipalTransactionScope } from './index.js';
import type { LocalPilotPrincipalTransactionPort } from './local-pilot-database.js';
import { postgresErrorCode } from './local-pilot-child-resource-support.js';

export const LOCAL_PILOT_GOVERNANCE_ACTIONS = [
  'set_co_guardian',
  'set_caregiver',
  'grant_admin',
  'remove_admin',
  'revoke',
  'propose_primary',
  'confirm_primary',
] as const;
export type LocalPilotGovernanceAction = (typeof LOCAL_PILOT_GOVERNANCE_ACTIONS)[number];
type Member = {
  memberId: string;
  relationship: 'husband' | 'wife' | null;
  role: FamilyMemberRole;
  systemAdmin: boolean;
  status: 'active' | 'revoked';
};
type State = {
  viewerMemberId: string;
  systemAdmin: boolean;
  role: FamilyMemberRole;
  revision: number;
  members: Member[];
  audit: {
    revision: number;
    actorMemberId: string;
    targetMemberId: string;
    action: LocalPilotGovernanceAction;
    occurredAt: string;
  }[];
  nextBeforeRevision: number | null;
  pendingHandoff:
    (Pick<Member, 'relationship' | 'role'> & { revision: number; targetMemberId: string }) | null;
};
export class LocalPilotGovernanceError extends Error {
  constructor(readonly reason: 'denied' | 'conflict' | 'invalid' | 'unavailable') {
    super('Member governance ' + reason);
  }
}
function safeError(error: unknown): LocalPilotGovernanceError {
  switch (postgresErrorCode(error)) {
    case '42501':
      return new LocalPilotGovernanceError('denied');
    case '40001':
      return new LocalPilotGovernanceError('conflict');
    case '22023':
      return new LocalPilotGovernanceError('invalid');
    default:
      return new LocalPilotGovernanceError('unavailable');
  }
}

/** The attested SQL functions authorize the current principal and expose only governance metadata. */
export class PgLocalPilotMemberGovernanceRepository {
  readonly #transactions: LocalPilotPrincipalTransactionPort;

  constructor(transactions: LocalPilotPrincipalTransactionPort) {
    this.#transactions = transactions;
  }

  async read(
    principal: PrincipalTransactionScope,
    beforeRevision: number | null,
    signal: AbortSignal,
  ): Promise<State> {
    try {
      return await this.#transactions.withPrincipalTransaction(
        principal,
        async (tx) => {
          const { rows } = await tx.query<{ state: State }>(
            'SELECT pa_local_pilot_member_governance_state($1::integer) AS state',
            [beforeRevision],
          );
          const state = rows[0]?.state;
          if (
            !state ||
            state.viewerMemberId !== principal.memberId ||
            typeof state.systemAdmin !== 'boolean'
          )
            throw new Error();
          return state;
        },
        { signal },
      );
    } catch (error) {
      throw safeError(error);
    }
  }

  async apply(
    principal: PrincipalTransactionScope,
    action: LocalPilotGovernanceAction,
    targetMemberId: string,
    expectedRevision: number,
    signal: AbortSignal,
  ): Promise<number> {
    try {
      return await this.#transactions.withPrincipalTransaction(
        principal,
        async (tx) => {
          const { rows } = await tx.query<{ revision: number }>(
            'SELECT pa_local_pilot_apply_member_governance($1::text, $2::uuid, $3::integer) AS revision',
            [action, targetMemberId, expectedRevision],
          );
          const revision = rows[0]?.revision;
          if (revision !== expectedRevision + 1) throw new Error();
          return revision;
        },
        { signal },
      );
    } catch (error) {
      throw safeError(error);
    }
  }
}

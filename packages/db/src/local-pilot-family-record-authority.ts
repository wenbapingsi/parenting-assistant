import { can, type FamilyMemberAction } from '@parenting-assistant/domain';

import type { PrincipalTransactionScope, Queryable } from './index.js';

type RecordAction = Extract<
  FamilyMemberAction,
  | `report:${string}`
  | `growth_record:${string}`
  | `child_resource:${string}`
  | `activity_event:${string}`
  | 'toy_ability_link:delete'
  | 'review_inbox:read'
  | 'review_inbox:mark_read'
>;

/** Resolve the actor in the transaction that reads, decrypts, or changes the family record. */
export function createFamilyRecordAuthorityGuard(
  AuthorityError: new () => Error,
  PersistenceError: new () => Error,
) {
  return async (
    transaction: Queryable,
    principal: PrincipalTransactionScope,
    action: RecordAction,
    serializeHousehold = false,
  ) => {
    const sharedLock =
      !serializeHousehold &&
      (action === 'report:read' ||
        action === 'report:read_source' ||
        action === 'child_resource:read' ||
        action === 'growth_record:read' ||
        action === 'review_inbox:read' ||
        action === 'review_inbox:mark_read');
    try {
      const household = await transaction.query(
        `SELECT household.id
         FROM local_pilot_households AS household
         WHERE household.id = $1 AND household.status = 'active' AND household.stop_use_epoch = 0
         ${sharedLock ? 'FOR SHARE OF household' : 'FOR UPDATE OF household'}`,
        [principal.householdId],
      );
      if (household.rowCount !== 1 || household.rows.length !== 1) throw new AuthorityError();

      const member = await transaction.query<{ role: unknown; system_admin: unknown }>(
        `SELECT member.role, member.system_admin
         FROM local_pilot_members AS member
         WHERE member.household_id = $1 AND member.id = $2
           AND member.status = 'active' AND member.revoked_at IS NULL
         FOR SHARE OF member`,
        [principal.householdId, principal.memberId],
      );
      const row = member.rows[0];
      if (
        member.rowCount !== 1 ||
        member.rows.length !== 1 ||
        !row ||
        (row.role !== 'primary_guardian' &&
          row.role !== 'co_guardian' &&
          row.role !== 'caregiver') ||
        typeof row.system_admin !== 'boolean' ||
        !can({ ...principal, role: row.role, systemAdmin: row.system_admin }, action, {
          householdId: principal.householdId,
          ownerMemberId: principal.memberId,
        })
      ) {
        throw new AuthorityError();
      }
    } catch (error) {
      if (error instanceof AuthorityError) throw error;
      throw new PersistenceError();
    }
  };
}

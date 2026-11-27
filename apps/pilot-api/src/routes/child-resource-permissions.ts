import {
  can,
  type FamilyMemberAction,
  type FamilyMemberAuthority,
} from '@parenting-assistant/domain';
import { strictObjectSchema } from '../http/schema.js';

export const journalPermissionActions = {
  canEdit: 'growth_record:edit',
  canArchiveRestore: 'growth_record:archive_restore',
  canDelete: 'growth_record:delete',
} as const satisfies Record<string, FamilyMemberAction>;

export const bookPermissionActions = {
  canEdit: 'child_resource:edit',
  canArchiveRestore: 'child_resource:archive_restore',
  canDelete: 'child_resource:delete',
  canRetireGoalOrChallenge: 'child_resource:retire_goal_or_challenge',
  canEditEvent: 'activity_event:edit',
  canDeleteEvent: 'activity_event:delete',
} as const satisfies Record<string, FamilyMemberAction>;

export const toyPermissionActions = {
  ...bookPermissionActions,
  canDeleteAbilityLink: 'toy_ability_link:delete',
} as const satisfies Record<string, FamilyMemberAction>;

export function resourcePermissions(
  member: FamilyMemberAuthority,
  actions: Readonly<Record<string, FamilyMemberAction>>,
) {
  return Object.fromEntries(
    Object.entries(actions).map(([key, action]) => [key, can(member, action, member)]),
  );
}

export function resourcePermissionsSchema(actions: Readonly<Record<string, FamilyMemberAction>>) {
  const keys = Object.keys(actions);
  return strictObjectSchema(
    keys,
    Object.fromEntries(keys.map((key) => [key, { type: 'boolean' }])),
  );
}

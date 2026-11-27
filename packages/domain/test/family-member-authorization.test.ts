import { describe, expect, it } from 'vitest';

import {
  authorizeFamilyMemberAction,
  can,
  type FamilyActionTarget,
  type FamilyMemberAction,
  type FamilyMemberAuthority,
} from '../src/index.js';

const householdId = '01890f3e-6b4a-7cc1-98c8-31a2f48c0123';
const otherHouseholdId = '01890f3e-6b4a-7cc1-88c8-31a2f48c0456';
const memberId = '01890f3e-6b4a-7cc1-a8c8-31a2f48c0789';
const otherMemberId = '01890f3e-6b4a-7cc1-b8c8-31a2f48c0999';

const primary: FamilyMemberAuthority = {
  householdId,
  memberId,
  role: 'primary_guardian',
  systemAdmin: false,
};
const coGuardian: FamilyMemberAuthority = { ...primary, role: 'co_guardian' };
const caregiver: FamilyMemberAuthority = { ...primary, role: 'caregiver' };
const target = { householdId };
const administrators = [primary, coGuardian].map((member) => ({ ...member, systemAdmin: true }));
const allMembers = [primary, coGuardian, caregiver, ...administrators];

describe('ADR-0004 family record grants', () => {
  const cases: {
    label: string;
    actions: FamilyMemberAction[];
    members: FamilyMemberAuthority[];
    target?: FamilyActionTarget;
  }[] = [
    {
      label: 'family members can maintain observations, drafts and activity records',
      actions: [
        'child_profile:read',
        'child_profile:edit_observations',
        'report:read',
        'report:edit_draft',
        'report:correct_with_new_source',
        'growth_record:read',
        'growth_record:edit',
        'child_resource:read',
        'child_resource:edit',
        'activity_event:edit',
        'document:intake_preview',
        'reference_knowledge:read',
        'review_inbox:read',
        'provider:read_public_status',
      ],
      members: allMembers,
    },
    {
      label:
        'both guardians can act on a confirmation or deactivate a report and delete everyday records',
      actions: [
        'child_profile:confirm',
        'child_profile:deactivate',
        'report:read_source',
        'report:correct_with_saved_source',
        'report:confirm',
        'report:deactivate',
        'growth_record:delete',
        'child_resource:delete',
        'activity_event:delete',
        'review_inbox:confirm_child_record',
      ],
      members: [primary, coGuardian, ...administrators],
    },
    {
      label:
        'editing identity, discarding drafts and permanent report deletion stay with the primary guardian',
      actions: [
        'child_profile:edit_identity',
        'child_profile:discard_draft',
        'report:discard_draft',
        'report:delete',
        'growth_record:archive_restore',
        'child_resource:archive_restore',
        'child_resource:retire_goal_or_challenge',
        'toy_ability_link:delete',
      ],
      members: allMembers.filter((member) => member.role === 'primary_guardian'),
    },
    {
      label: 'system management is an independent assignment',
      actions: [
        'reference_knowledge:publish',
        'reference_knowledge:manage',
        'provider:configure',
        'knowledge_engine:configure',
        'members:read_roles_and_audit',
      ],
      members: administrators,
    },
    {
      label: 'only assigned administrators can manage another household member',
      actions: [
        'members:change_role',
        'members:change_admin',
        'members:revoke',
        'members:propose_primary_handoff',
      ],
      members: administrators,
      target: { householdId, targetMemberId: otherMemberId },
    },
  ];

  it.each(cases)('$label', ({ actions, members, target: resource = target }) => {
    for (const action of actions) {
      for (const actor of allMembers) {
        expect(can(actor, action, resource), action).toBe(members.includes(actor));
        expect(can(actor, action, { ...resource, householdId: otherHouseholdId }), action).toBe(
          false,
        );
      }
    }
  });

  it('rejects self-grants, self-revocation and unscoped role changes', () => {
    for (const actor of administrators) {
      for (const action of [
        'members:change_role',
        'members:change_admin',
        'members:revoke',
      ] as const) {
        expect(can(actor, action, { householdId, targetMemberId: actor.memberId })).toBe(false);
        expect(can(actor, action, { householdId })).toBe(false);
      }
    }
  });

  it('an administrator may nominate themselves but only the current primary may approve the incoming guardian', () => {
    const admin = { ...coGuardian, systemAdmin: true };
    const successor = { householdId, targetMemberId: admin.memberId };
    const outgoing = { ...primary, memberId: otherMemberId };
    expect(can(admin, 'members:propose_primary_handoff', successor)).toBe(true);
    expect(can(admin, 'members:confirm_primary_handoff', successor)).toBe(false);
    expect(can(outgoing, 'members:confirm_primary_handoff', successor)).toBe(true);
    expect(
      can(outgoing, 'members:confirm_primary_handoff', {
        householdId,
        targetMemberId: outgoing.memberId,
      }),
    ).toBe(false);
  });
});

describe('private conversations and member-specific data', () => {
  it('limits ordinary workspace and inbox read marks to the current member', () => {
    for (const action of ['private_chat:member_workspace', 'review_inbox:mark_read'] as const) {
      for (const member of allMembers) {
        expect(can(member, action, { householdId, ownerMemberId: member.memberId })).toBe(true);
        expect(can(member, action, { householdId, ownerMemberId: otherMemberId })).toBe(false);
        expect(can(member, action, target)).toBe(false);
      }
    }
  });

  it('isolates administrative search and record access from member and model paths', () => {
    for (const member of allMembers) {
      const adminPage = { householdId, accessPath: 'admin_review' as const };
      expect(can(member, 'private_chat:admin_search', adminPage)).toBe(member.systemAdmin);
      expect(can(member, 'private_chat:admin_read', adminPage)).toBe(false);
      const record = { ...adminPage, ownerMemberId: otherMemberId };
      for (const action of ['private_chat:admin_search', 'private_chat:admin_read'] as const) {
        expect(can(member, action, record)).toBe(member.systemAdmin);
        expect(can(member, action, { ...record, accessPath: 'model' })).toBe(false);
        expect(can(member, action, { ...record, accessPath: 'member' })).toBe(false);
        expect(can(member, action, { ...record, householdId: otherHouseholdId })).toBe(false);
      }
      expect(
        can(member, 'private_chat:member_workspace', {
          ...adminPage,
          ownerMemberId: member.memberId,
        }),
      ).toBe(false);
      expect(can(member, 'private_chat:model_context', record)).toBe(false);
    }
  });

  it('only grants model history for the member who owns the conversation', () => {
    for (const member of allMembers) {
      const model = { householdId, accessPath: 'model' as const };
      expect(
        can(member, 'private_chat:model_context', { ...model, ownerMemberId: member.memberId }),
      ).toBe(true);
      expect(
        can(member, 'private_chat:model_context', { ...model, ownerMemberId: otherMemberId }),
      ).toBe(false);
      expect(can(member, 'private_chat:model_context', model)).toBe(false);
      expect(
        can(member, 'private_chat:model_context', { householdId, ownerMemberId: member.memberId }),
      ).toBe(false);
    }
  });
});

describe('invalid or stale family authority', () => {
  it('denies absent, pending and revoked memberships', () => {
    for (const member of [
      undefined,
      null,
      { ...primary, status: 'pending' as const },
      { ...primary, status: 'revoked' as const },
    ]) {
      expect(can(member, 'child_profile:read', target)).toBe(false);
    }
  });

  it('denies invalid identity, incompatible grants and unknown actions', () => {
    for (const member of [
      { ...primary, householdId: '' },
      { ...primary, memberId: '' },
      { ...primary, role: 'viewer' },
      { ...caregiver, systemAdmin: true },
      { ...coGuardian, systemAdmin: 'false' },
    ]) {
      expect(
        authorizeFamilyMemberAction(member as FamilyMemberAuthority, 'child_profile:read', target),
      ).toEqual({ allowed: false, reason: 'invalid_membership' });
    }
    for (const action of ['other', 'constructor', '__proto__']) {
      expect(can(primary, action as FamilyMemberAction, target)).toBe(false);
    }
  });
});

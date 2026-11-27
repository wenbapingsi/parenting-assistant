import { can, type FamilyMemberAuthority } from '@parenting-assistant/domain';
import { strictObjectSchema } from '../http/schema.js';

export function reportCorrectionAction(body: unknown) {
  return body !== null && typeof body === 'object' && Object.hasOwn(body, 'source')
    ? 'report:correct_with_new_source'
    : 'report:correct_with_saved_source';
}

export function authorizedReportCollection<
  T extends {
    id: string;
    correctedFromId: string | null;
    status: string;
    confirmedAt: string | null;
  },
>(member: FamilyMemberAuthority, snapshots: readonly T[]) {
  const canDelete = can(member, 'report:delete', member);
  const referencedIds = new Set(
    snapshots.flatMap(({ correctedFromId }) => (correctedFromId === null ? [] : [correctedFromId])),
  );
  const reports = snapshots.map((report) =>
    Object.freeze({
      ...report,
      canPermanentlyDelete:
        canDelete &&
        !referencedIds.has(report.id) &&
        (report.correctedFromId === null ||
          (report.status === 'superseded' && report.confirmedAt === null)),
    }),
  );
  return Object.freeze({
    canEdit: can(member, 'report:edit_draft', member),
    canConfirm: can(member, 'report:confirm', member),
    canDeactivate: can(member, 'report:deactivate', member),
    canDelete,
    canDiscardDraft: can(member, 'report:discard_draft', member),
    canReadSource: can(member, 'report:read_source', member),
    canCorrectWithSavedSource: can(member, 'report:correct_with_saved_source', member),
    canCorrectWithNewSource: can(member, 'report:correct_with_new_source', member),
    reports: Object.freeze(reports),
  });
}

export function reportCollectionResponseSchema(reportsSchema: Readonly<Record<string, unknown>>) {
  const properties = {
    canEdit: { type: 'boolean' },
    canConfirm: { type: 'boolean' },
    canDeactivate: { type: 'boolean' },
    canDelete: { type: 'boolean' },
    canDiscardDraft: { type: 'boolean' },
    canReadSource: { type: 'boolean' },
    canCorrectWithSavedSource: { type: 'boolean' },
    canCorrectWithNewSource: { type: 'boolean' },
    reports: reportsSchema,
  };
  return strictObjectSchema(Object.keys(properties), properties);
}

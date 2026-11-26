import { UUID_V7_PATTERN } from '../http/request.js';

type PublicReportLineage = Readonly<{
  lineageRootId: string;
  correctedFromId: string | null;
  revisionNumber: number;
  isCurrent: boolean;
  correctionDiff: Readonly<{ changedFields: readonly string[]; sourceChanged: boolean }> | null;
}>;

export function publicReportLineage(
  value: Readonly<{
    id: string;
    lineageRootId: unknown;
    correctedFromId: unknown;
    revisionNumber: unknown;
    isCurrent: unknown;
    changedFields: unknown;
    sourceChanged: unknown;
    status: unknown;
  }>,
  allowedChangedFields: ReadonlySet<string>,
  persistenceError: () => Error,
): PublicReportLineage {
  if (
    typeof value.lineageRootId !== 'string' ||
    !UUID_V7_PATTERN.test(value.lineageRootId) ||
    (value.correctedFromId !== null &&
      (typeof value.correctedFromId !== 'string' ||
        !UUID_V7_PATTERN.test(value.correctedFromId))) ||
    !Number.isSafeInteger(value.revisionNumber) ||
    (value.revisionNumber as number) < 1 ||
    (value.revisionNumber as number) > 2_147_483_647 ||
    typeof value.isCurrent !== 'boolean' ||
    !Array.isArray(value.changedFields) ||
    typeof value.sourceChanged !== 'boolean' ||
    value.changedFields.some(
      (field) => typeof field !== 'string' || !allowedChangedFields.has(field),
    ) ||
    new Set(value.changedFields).size !== value.changedFields.length ||
    (value.isCurrent && value.status !== 'confirmed')
  ) {
    throw persistenceError();
  }
  const changedFields = Object.freeze([...(value.changedFields as readonly string[])]);
  if (value.correctedFromId === null) {
    if (
      value.lineageRootId !== value.id ||
      value.revisionNumber !== 1 ||
      changedFields.length !== 0 ||
      value.sourceChanged
    ) {
      throw persistenceError();
    }
    return Object.freeze({
      lineageRootId: value.lineageRootId,
      correctedFromId: null,
      revisionNumber: 1,
      isCurrent: value.isCurrent,
      correctionDiff: null,
    });
  }
  if (
    value.correctedFromId === value.id ||
    (value.revisionNumber as number) < 2 ||
    (changedFields.length === 0 && !value.sourceChanged)
  ) {
    throw persistenceError();
  }
  return Object.freeze({
    lineageRootId: value.lineageRootId,
    correctedFromId: value.correctedFromId,
    revisionNumber: value.revisionNumber as number,
    isCurrent: value.isCurrent,
    correctionDiff: Object.freeze({ changedFields, sourceChanged: value.sourceChanged }),
  });
}

export function hasValidPublicReportLineages(
  reports: readonly (PublicReportLineage &
    Readonly<{ id: string; status: string; confirmedAt: string | null }>)[],
): boolean {
  const byId = new Map(reports.map((report) => [report.id, report]));
  const currentRoots = new Set<string>();
  const lineageRevisions = new Set<string>();
  const nonDiscardedSuccessorParentIds = new Set<string>();
  for (const report of reports) {
    const revisionKey = `${report.lineageRootId}\0${report.revisionNumber}`;
    if (lineageRevisions.has(revisionKey)) return false;
    lineageRevisions.add(revisionKey);
    if (report.isCurrent) {
      if (currentRoots.has(report.lineageRootId)) return false;
      currentRoots.add(report.lineageRootId);
    }
    if (report.correctedFromId === null) continue;
    const parent = byId.get(report.correctedFromId);
    if (
      parent === undefined ||
      parent.lineageRootId !== report.lineageRootId ||
      parent.revisionNumber >= report.revisionNumber
    ) {
      return false;
    }
    const discardedAttempt = report.status === 'superseded' && report.confirmedAt === null;
    if (!discardedAttempt) {
      if (nonDiscardedSuccessorParentIds.has(parent.id)) return false;
      nonDiscardedSuccessorParentIds.add(parent.id);
    }
  }
  return true;
}

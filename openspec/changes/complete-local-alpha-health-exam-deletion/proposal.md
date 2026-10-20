## Why

The health-exam lifecycle can retain an accidentally uploaded, duplicated, or wrong-child report as a
draft, confirmed record, or superseded history entry. Discarding a draft or deactivating a confirmed
record stops active use but deliberately preserves both the structured report and encrypted original,
so it does not provide the same correction path already available for one ASQ-3 report.

## What Changes

- Add an explicit wife/family-steward-only permanent deletion action for one health-exam report in any
  lifecycle state.
- Delete the structured `child-health-exam/v1` envelope and encrypted original atomically from the
  active PostgreSQL row.
- Require the exact current version, same-origin session, CSRF token, and literal
  `confirmPermanentDeletion: true` acknowledgement, with a separate irreversible browser confirmation.
- Keep stale, absent, other-household, wrong-document-kind, and unauthorized targets fail-closed.
- Advance the ordered database migration, exact RLS/attestation, purge/offline inventories, API, WebUI,
  retention, runbook, product architecture, requirements, and traceability contracts together.

## Capabilities

### New Capabilities

- `local-alpha-health-exam-deletion`: Deliberate permanent removal of one retained health-exam report
  and its encrypted original from the supervised local Alpha active store.

## Non-goals

- Automatic duplicate detection, bulk deletion, trash, undo, retention scheduling, or a deletion SLA
- Proving erasure from PostgreSQL WAL, filesystem snapshots, backups, browser downloads, exports, or
  provider systems
- Deleting ASQ-3 reports, child profiles, growth journals, conversations, knowledge documents, or a
  whole household through the health-exam route
- Creating a corrected successor for an already confirmed ASQ-3 or health-exam report
- Splitting the current profile-revision compatibility timeline into an independently persisted growth
  journal

## Dependencies

- Existing protected `child-health-exam/v1` rows, optimistic versions, session/CSRF boundary,
  wife-only lifecycle authority, and household purge path
- Existing ASQ-3 single-record deletion pattern and supervised loopback Alpha WebUI

## Rollout Assumptions

- Migration and service restart never delete an existing report; the wife must select the exact report
  and confirm the action in the WebUI.
- Health and ASQ reports are not copied into AnythingLLM/RAGFlow, so deletion has no corresponding
  knowledge-engine operation.
- A deleted confirmed report immediately disappears from history, active measurement comparison,
  source access, and future latest-confirmed selection. Existing conversation turns are not rewritten.

## Breaking-change Impact

The exact local database contract gains ordered migration `0014` and a wife-only health-exam DELETE
RLS policy on the shared structured-document relation. Public health-exam collection responses gain
`canDelete`; exact-shape clients must update. No retained report is changed during migration.

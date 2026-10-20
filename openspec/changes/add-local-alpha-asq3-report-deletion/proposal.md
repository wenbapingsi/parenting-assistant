## Why

The local Alpha intentionally keeps same-stage ASQ-3 reassessments as independent records, but a
mistaken duplicate upload currently has no final removal action. Discarding a draft or deactivating a
confirmed report only stops active use and still retains the encrypted source, consumes the 256-report
limit, and leaves the duplicate visible in history.

## What Changes

- Add an explicit wife/family-steward-only permanent deletion action for one ASQ-3 report, regardless
  of whether it is a draft, confirmed, or superseded history record.
- Delete the structured report and encrypted original together from the active PostgreSQL table.
- Require the exact current version, same-origin session, CSRF token, and a literal permanent-deletion
  acknowledgement; show an irreversible browser confirmation before sending the request.
- Keep stale, absent, cross-household, and unauthorized targets fail-closed without revealing report
  contents or existence.
- Advance the exact database migration, RLS/grant, purge ledger, bootstrap/upgrade, offline evidence,
  API, WebUI, product architecture, retention, runbook, and traceability contracts together.

## Capabilities

### New Capabilities

- `local-alpha-asq3-report-deletion`: Explicit permanent removal of one retained ASQ-3 report and its
  encrypted original in the supervised local Alpha.

## Non-goals

- Bulk deletion, undo, trash, timed retention, backup/WAL erasure proof, or production deletion SLA
- Deleting health-exam records, child-profile revisions, conversations, knowledge documents, or a
  whole household
- Guessing which duplicate the user intends to remove or automatically deduplicating reports
- Rewriting old encrypted conversation turns that previously recorded a binding to the deleted report

## Dependencies

- Existing ASQ-3 source-backed report table, optimistic versions, session/CSRF boundary, wife-only
  lifecycle authority, and household purge path
- Existing supervised loopback Alpha WebUI and in-place ordered database upgrade command

## Rollout Assumptions

- The operator selects the duplicate in the WebUI; migration and service restart never delete an
  existing report by themselves.
- Reports are not copied into AnythingLLM/RAGFlow, so this operation has no knowledge-engine object to
  delete.
- A deleted report disappears from lists, trends, source downloads, and future model-context lookup.
  A conversation already bound to it remains retained but can no longer continue with that report.

## Breaking-change Impact

The exact local database contract gains ordered migration `0011`, one wife-only DELETE RLS policy,
and a runtime DELETE grant on the shared structured-document table. Public ASQ collection responses
gain `canDelete`; existing clients that require an exact response shape must update. No report is
deleted during migration.

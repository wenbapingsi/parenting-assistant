## Context

ASQ-3 and health-exam documents currently share one protected physical relation but remain isolated by
immutable logical `document_type` and `schema_id` discriminators. A health-exam row owns its encrypted
structured envelope, encrypted source container, source metadata/fingerprint, and lifecycle provenance.
Deleting that one row can therefore remove the active retained report and original atomically without
introducing a second cleanup transaction.

## Authority and Interaction

1. The authenticated wife/family steward expands the exact health-exam card and chooses **永久删除**.
2. The browser states that structured data and the original will be removed and asks for an irreversible
   confirmation.
3. The request sends exactly `expectedVersion` and `confirmPermanentDeletion: true`, plus the existing
   CSRF proof, to `DELETE /pilot/v1/health-exams/:id`.
4. The API rechecks active household/member authority and wife status, then calls a principal-scoped
   compare-and-delete repository operation.
5. Success returns the server-authoritative bounded collection. The browser clears any matching editor
   state, revokes the source preview object URL, and rerenders history and active measurements.

Husbands may continue to create, edit, or discard drafts but cannot permanently destroy retained health
history. Button visibility is convenience only; the API, repository authority lock, and RLS policy each
keep the operation restricted.

## Persistence and Concurrency

Migration `0014` requires the exact `0001`–`0013` ledger and the existing ASQ DELETE contract. It adds a
separate `FOR DELETE` RLS policy constrained to the active household, current active wife, logical
`child_health_exam`, and schema `child-health-exam/v1`. The existing runtime DELETE table grant remains
narrowed by the two document-kind-specific policies.

The repository locks active household authority, selects the exact logical health row, distinguishes a
stale version from an absent inaccessible coordinate without exposing content, and deletes only the
matching `(household_id, id, version, document_type, schema_id)` row. Draft, confirmed, and superseded
records are eligible. No tombstone is retained, so retrying after a successful commit receives the same
non-enumerating absent-target result as any other missing coordinate.

The protected report and source are columns of the same row and are removed by one PostgreSQL DELETE.
This evidence is limited to the active table. It does not prove erasure from WAL, snapshots, backups,
prior downloads/exports, or another system.

## Read and Model Effects

History, active measurement comparison, source access, and latest-confirmed health selection read the
same active relation, so a committed delete makes the record unavailable to all four paths. Existing
encrypted turns may continue to state which health-exam version was used previously; the deletion does
not rewrite those independent conversation records.

ASQ-3 and health reports are not indexed into AnythingLLM/RAGFlow. The route therefore neither calls a
knowledge engine nor claims to delete public reference documents.

## Failure Handling

- Missing, false, or extra acknowledgement fields are rejected before repository access.
- Husband, revoked member, stopped household, stale version, wrong logical document kind, and
  cross-household targets cannot remove a row.
- A database failure leaves the authoritative collection unchanged; the browser never optimistically
  removes the card.
- Public failures and logs exclude report fields, source bytes, filenames, ciphertext, and raw SQL
  diagnostics.

## E1.1 Sequencing

This change is the first E1.1A maintenance slice. It deliberately does not claim that the current
profile-revision-derived growth timeline is an independently persisted journal, and it does not allow
editing a confirmed report in place or creating a linked corrected successor. Those remain separate
follow-up changes because each needs its own migration, history semantics, conflict rules, and UI review
contract.

## Alternatives

### Reuse “停用报告”

Rejected. Deactivation correctly keeps audit history and the original, so it cannot remove a mistaken
duplicate or release retained-report capacity.

### Allow either spouse to delete

Deferred. Permanent destruction follows the existing wife/family-steward authority used for health
confirmation and deactivation; either spouse can still discard an unneeded draft before confirmation.

### Add correction lineage in the same migration

Rejected for this slice. A correction chain needs immutable predecessor/successor semantics, active
selection rules, difference display, and deletion behavior across linked versions. Adding those rules to
a narrowly auditable delete policy would blur rollout and rollback boundaries.

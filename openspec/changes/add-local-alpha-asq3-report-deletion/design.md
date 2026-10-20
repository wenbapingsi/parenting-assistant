## Context

ASQ-3 drafts, confirmed reports, and superseded reports all remain retained by design. That history is
valuable for genuine reassessments, but it gives the family no way to correct an accidental duplicate.
Because each row contains both the protected business envelope and protected source container, a
single row deletion can remove the active structured record and original atomically.

## Authority and Interaction

The operation is deliberately narrower than household purge:

1. The authenticated wife/family steward expands the exact report card and chooses **永久删除**.
2. The browser states that both structured data and the original will be permanently removed and asks
   for explicit confirmation.
3. The request sends exactly `expectedVersion` and `confirmPermanentDeletion: true`, plus the existing
   CSRF header, to `DELETE /pilot/v1/asq3-reports/:id`.
4. The API rechecks active household/member authority and wife status, then invokes a principal-scoped
   compare-and-delete repository operation.
5. Success returns the server-authoritative bounded collection. The browser revokes any object URL for
   the deleted source and rerenders reports and the active trend.

Husbands may still create/edit/discard drafts, but cannot permanently delete retained ASQ history.
The route never infers consent from button visibility, lifecycle status, or a missing body field.

## Persistence and Concurrency

Migration `0011` requires the exact `0001`–`0010` ledger and existing ASQ contract. It creates a
`FOR DELETE` RLS policy constrained to the active household, current active wife, logical
`asq3_report`, and `asq3-report/v1`, then grants runtime DELETE on the table. The repository additionally
locks the active household authority and deletes only `(household_id, id, version, document_type,
schema_id)` in one statement. Draft, confirmed, and superseded rows are all eligible.

An exact stale version conflicts. An absent, deleted, or other-household coordinate returns the same
non-enumerating not-found result. Deletion is not replay-idempotent because no tombstone is retained;
the first success returns the updated collection and a later retry observes absence.

The row owns the encrypted report envelope, source media metadata, keyed source fingerprint, and
encrypted source container, so PostgreSQL removes them together. This does not prove erasure from WAL,
filesystem snapshots, backups, exported files, browser downloads, or provider systems.

## Read and Model Effects

Normal report lists, trend construction, source download, and new-conversation report selection all
read the same active table, so the row becomes unavailable immediately after commit. Existing turn
envelopes retain their historical report ID/version and generation-use flag. A later continuation
cannot resolve the missing binding and remains read-only rather than silently selecting another
report or sending context-free generation.

ASQ and health records are not uploaded into the external knowledge engine. Therefore this operation
does not call AnythingLLM/RAGFlow and cannot accidentally delete public knowledge documents.

## Failure Handling

- Invalid/extra/missing acknowledgement fields are rejected before repository access.
- Husband, revoked member, stopped household, stale version, wrong logical document kind, and
  cross-household targets cannot delete a row.
- Database failure leaves the existing collection visible and retryable; the UI does not optimistically
  remove a card.
- Public errors and logs do not include report contents, source bytes, filename, ciphertext, or raw
  database diagnostics.

## Alternatives

### Reuse “停用报告”

Rejected. Deactivation correctly preserves audit history and source, so it neither fixes an accidental
duplicate nor frees retained-report capacity.

### Allow either spouse to delete

Deferred. Permanent destruction is aligned with the existing wife/family-steward authority for
confirmation and deactivation, while draft discard remains available to both spouses.

### Keep a deletion tombstone

Rejected for this slice. A tombstone would continue consuming/reporting retained metadata and require
a new retention and purge contract. The existing conversation envelope already preserves bounded
historical use provenance without retaining the report row.

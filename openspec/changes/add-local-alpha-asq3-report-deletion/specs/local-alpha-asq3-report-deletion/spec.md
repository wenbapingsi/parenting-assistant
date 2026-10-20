## Purpose

Define a deliberate, authority-checked way to permanently remove one accidentally retained ASQ-3
report and its original from the supervised local Alpha.

## ADDED Requirements

### Requirement: Permanent deletion MUST require explicit family-steward authority

Only the authenticated active wife/family steward MUST be able to permanently delete an ASQ-3 report.
The request MUST carry the current report version, the existing CSRF proof, and a literal
`confirmPermanentDeletion: true` acknowledgement. UI visibility MUST NOT substitute for server-side
authority or acknowledgement checks.

#### Scenario: Wife deletes a duplicate

- **WHEN** the active wife confirms permanent deletion of an exact current report version
- **THEN** the system deletes that report atomically and returns the authoritative collection without it

#### Scenario: Husband attempts permanent deletion

- **WHEN** the authenticated husband sends the same request for a visible household report
- **THEN** the system rejects it without changing the structured report, source, lifecycle, or version

#### Scenario: Acknowledgement is absent or false

- **WHEN** a client omits the permanent-deletion acknowledgement, sets it to false, or sends extra fields
- **THEN** the request is rejected before any report mutation

### Requirement: Deletion MUST remove the report and retained original together

One successful operation MUST remove the target row's structured report envelope, encrypted source,
source metadata, fingerprint, and lifecycle/provenance fields from the active PostgreSQL table. It MUST
admit draft, confirmed, and superseded ASQ-3 reports, and MUST NOT delete health reports or any other
logical document kind.

#### Scenario: A confirmed report is deleted

- **WHEN** the wife deletes a confirmed ASQ-3 report
- **THEN** it disappears from report history, trend views, source download, future report selection, and
  future model-context resolution

#### Scenario: A superseded duplicate is deleted

- **WHEN** the wife deletes a discarded or deactivated ASQ-3 history record
- **THEN** its retained source and structured row are removed and it no longer consumes report capacity

#### Scenario: A health record shares the physical table

- **WHEN** a delete target is not logically `asq3_report` with schema `asq3-report/v1`
- **THEN** the ASQ deletion operation does not remove it

### Requirement: Concurrent and missing targets MUST fail without silent substitution

Deletion MUST compare the exact current version. A stale request MUST conflict; an absent,
already-deleted, other-household, or inaccessible coordinate MUST produce the same non-enumerating
not-found behavior. The system MUST NOT automatically choose a similarly dated or same-stage report.

#### Scenario: Another action changes the report first

- **WHEN** the submitted expected version no longer matches the target row
- **THEN** deletion fails and the newer current row remains unchanged

#### Scenario: The browser retries after successful deletion

- **WHEN** the same coordinate is submitted again after the row is gone
- **THEN** the system returns the ordinary non-enumerating absent-target result and deletes nothing else

### Requirement: Historical use MUST remain truthful after report deletion

Existing encrypted conversation turns MAY retain the deleted report coordinate, version, and prior
generation-use provenance. A continuation that can no longer resolve its bound report MUST NOT switch
to another report or continue as if no binding had existed.

#### Scenario: Conversation was bound to the deleted report

- **WHEN** a member opens or continues a conversation whose stored binding points to the deleted report
- **THEN** history remains visible but report-bound generation is unavailable and no replacement report
  is selected implicitly

### Requirement: Deletion claims MUST stay within active-storage evidence

Product copy and documentation MUST state that the operation removes the active database row and
encrypted original, but MUST NOT claim erasure from PostgreSQL WAL, filesystem snapshots, backups,
previous downloads/exports, provider systems, or knowledge engines. The operation MUST NOT call an
external knowledge engine because ASQ reports are not indexed there.

#### Scenario: The delete response succeeds

- **WHEN** the active-row delete commits
- **THEN** the UI may state that this report and original were permanently removed from the local Alpha
  active store, without presenting that result as a backup-erasure or household-purge certificate

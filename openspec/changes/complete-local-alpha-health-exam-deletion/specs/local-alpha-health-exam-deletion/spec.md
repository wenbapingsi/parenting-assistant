## Purpose

Define a deliberate, authority-checked way to permanently remove one accidentally retained health-exam
report and its encrypted original from the supervised local Alpha active store.

## ADDED Requirements

### Requirement: Permanent deletion MUST require explicit family-steward authority

Only the authenticated active wife/family steward MUST be able to permanently delete a health-exam
report. The request MUST carry the current report version, existing CSRF proof, and a literal
`confirmPermanentDeletion: true` acknowledgement. UI visibility MUST NOT substitute for server-side
authority, version, or acknowledgement checks.

#### Scenario: Wife deletes a duplicate

- **WHEN** the active wife confirms permanent deletion of an exact current health-exam version
- **THEN** the system deletes that report atomically and returns the authoritative collection without it

#### Scenario: Husband attempts permanent deletion

- **WHEN** the authenticated husband submits the same request for a visible household report
- **THEN** the system rejects it without changing the structured report, source, lifecycle, or version

#### Scenario: Acknowledgement is absent or false

- **WHEN** a client omits the acknowledgement, sets it to false, or sends an extra body field
- **THEN** the request is rejected before any report mutation

### Requirement: Deletion MUST remove the health report and retained original together

One successful operation MUST remove the target row's structured envelope, encrypted source, source
metadata/fingerprint, and lifecycle provenance from the active PostgreSQL table. It MUST admit draft,
confirmed, and superseded health-exam records, and MUST NOT delete an ASQ-3 or other logical document.

#### Scenario: A confirmed health exam is deleted

- **WHEN** the wife deletes a confirmed health-exam report
- **THEN** it disappears from history, active measurement comparison, source access, and future
  latest-confirmed assistant-context selection

#### Scenario: A superseded health exam is deleted

- **WHEN** the wife deletes a discarded or deactivated health-exam history record
- **THEN** its protected source and structured row are removed and it no longer consumes report capacity

#### Scenario: An ASQ report shares the physical table

- **WHEN** a target is not logically `child_health_exam` with schema `child-health-exam/v1`
- **THEN** the health-exam deletion operation does not remove it

### Requirement: Concurrent and missing targets MUST fail without silent substitution

Deletion MUST compare the exact current version. A stale request MUST conflict; an absent,
already-deleted, other-household, or inaccessible coordinate MUST produce the same non-enumerating
not-found behavior. The system MUST NOT choose a similarly dated report automatically.

#### Scenario: Another action changes the report first

- **WHEN** the submitted expected version no longer matches the target row
- **THEN** deletion fails and the newer current row remains unchanged

#### Scenario: The browser retries after successful deletion

- **WHEN** the same coordinate is submitted again after the row is gone
- **THEN** the system returns the ordinary absent-target result and deletes nothing else

### Requirement: Historical conversation provenance MUST remain truthful

Existing encrypted conversation turns MAY retain the deleted health-exam coordinate, version, and prior
generation-use provenance. The system MUST NOT rewrite those turns or silently relabel another report as
the source of an old answer.

#### Scenario: An answer used the deleted report

- **WHEN** a member later reads an answer whose retained provenance names the deleted report version
- **THEN** that historical provenance remains unchanged while the source report itself is unavailable

### Requirement: Deletion claims MUST stay within active-storage evidence

Product copy and documentation MUST state that the operation removes the active database row and
encrypted original, but MUST NOT claim erasure from PostgreSQL WAL, filesystem snapshots, backups,
previous downloads/exports, provider systems, or knowledge engines. The operation MUST NOT call an
external knowledge engine because health reports are not indexed there.

#### Scenario: The delete response succeeds

- **WHEN** the active-row delete commits
- **THEN** the UI may state that this report and original were permanently removed from the local Alpha
  active database without presenting that result as a backup-erasure or household-purge certificate

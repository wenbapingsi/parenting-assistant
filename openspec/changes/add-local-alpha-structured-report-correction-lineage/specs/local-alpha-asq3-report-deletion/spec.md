## MODIFIED Requirements

### Requirement: Deletion MUST remove the report and retained original together

One successful operation MUST remove the eligible target row's structured report envelope, encrypted
source, source metadata/fingerprint, and lifecycle provenance from the active PostgreSQL table. It MUST
admit an unlinked root in any lifecycle state and MAY admit an abandoned correction attempt only when it
has no descendant and belongs to no confirmed correction chain. It MUST NOT delete a health report or
other logical document.

Deleting a trailing discarded attempt also removes that attempt's revision reservation. A later
correction attempt MAY reuse the now-absent tail revision number; deletion does not retain an allocator
or tombstone.

The operation MUST reject a current parent while an active correction draft exists. Once a correction
has been confirmed, every predecessor and successor in that confirmed correction chain MUST be ineligible
for single-report permanent deletion. The system MUST NOT break a confirmed chain, relabel another row as
the deleted revision, or reactivate a predecessor. This change does not add whole-chain deletion;
household purge remains the separate all-payload removal path.

#### Scenario: An independent confirmed report is deleted

- **WHEN** the wife deletes an exact confirmed ASQ-3 root that has no correction relationship
- **THEN** it disappears from report history, trend views, source download, future report selection, and
  report-bound generation

#### Scenario: An abandoned unconfirmed attempt is deleted

- **WHEN** the wife deletes an exact discarded correction attempt with no descendant or confirmed edge
- **THEN** that attempt's retained source and structured row are removed without changing the current parent

#### Scenario: A current parent has an active correction draft

- **WHEN** the wife attempts to permanently delete that parent before resolving the draft
- **THEN** deletion conflicts and neither parent nor child changes

#### Scenario: A confirmed correction-chain node is selected

- **WHEN** the wife attempts to permanently delete any predecessor or successor in a confirmed correction chain
- **THEN** the operation rejects single-row deletion and does not promote or substitute another revision

#### Scenario: A health record shares the physical table

- **WHEN** a target is not logically `asq3_report` with schema `asq3-report/v1`
- **THEN** the ASQ deletion operation does not remove it

## MODIFIED Requirements

### Requirement: Deletion MUST remove the health report and retained original together

One successful operation MUST remove the eligible target row's structured envelope, encrypted source,
source metadata/fingerprint, and lifecycle provenance from the active PostgreSQL table. It MUST admit an
unlinked health-exam root in any lifecycle state and MAY admit an abandoned correction attempt only when
it has no descendant and belongs to no confirmed correction chain. It MUST NOT delete an ASQ-3 or other
logical document.

Deleting a trailing discarded attempt also removes that attempt's revision reservation. A later
correction attempt MAY reuse the now-absent tail revision number; deletion does not retain an allocator
or tombstone.

The operation MUST reject a current parent while an active correction draft exists. After correction
confirmation, every predecessor and successor in that confirmed correction chain MUST be ineligible for
single-report permanent deletion. The system MUST NOT break a chain, reactivate a predecessor, or choose
a similarly dated replacement. Whole-chain deletion is outside this change; household purge remains the
separate complete-removal path.

#### Scenario: An independent confirmed health exam is deleted

- **WHEN** the wife deletes an exact confirmed health-exam root with no correction relationship
- **THEN** it disappears from history, measurement comparison, source access, and future latest-confirmed
  assistant-context selection

#### Scenario: An abandoned unconfirmed attempt is deleted

- **WHEN** the wife deletes an exact discarded correction attempt with no descendant or confirmed edge
- **THEN** the attempt's structured payload and protected source are removed without changing the parent

#### Scenario: A current parent has an active correction draft

- **WHEN** the wife attempts to permanently delete the parent before resolving that draft
- **THEN** deletion conflicts and neither report changes

#### Scenario: A confirmed health correction-chain node is selected

- **WHEN** the wife attempts to permanently delete any predecessor or successor in a confirmed health chain
- **THEN** the operation rejects single-row deletion and no historical version becomes current

#### Scenario: An ASQ report shares the physical table

- **WHEN** a target is not logically `child_health_exam` with schema `child-health-exam/v1`
- **THEN** the health-exam deletion operation does not remove it

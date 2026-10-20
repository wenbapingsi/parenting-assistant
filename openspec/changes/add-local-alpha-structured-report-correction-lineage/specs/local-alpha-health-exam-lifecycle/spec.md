## ADDED Requirements

### Requirement: Health-exam correction lineage MUST be immutable and type-local

Every health-exam row MUST expose one immutable lineage root, optional direct predecessor, positive
lineage revision number, and current flag under the same household and logical `child_health_exam` /
`child-health-exam/v1` discriminator. A root MUST identify itself, have no predecessor, and use revision
one. A correction MUST retain the predecessor's root and MUST NOT refer to an ASQ-3 or another household.
Each lineage MUST have at most one `confirmed + is_current` row.

Migration `0017` MUST make each pre-existing health-exam row an independent root and MUST NOT infer
lineage from exam date, age, measurements, filename, fingerprint, or creation order. Pre-existing
confirmed rows are current only in their own lineages; existing drafts and retired history are not.

#### Scenario: Similar existing exams are migrated

- **WHEN** two pre-existing health exams contain the same exam date and measurements
- **THEN** each becomes revision one of a separate lineage
- **AND** the migration creates no predecessor edge between them

#### Scenario: Cross-kind predecessor is submitted

- **WHEN** a health correction attempts to identify an ASQ-3 report as its predecessor or root
- **THEN** SQL and repository validation reject it without revealing or changing either record

### Requirement: A current confirmed health exam MUST create a re-protected correction draft

Either active spouse MUST be able to create a correction draft from an exact current confirmed
health-exam version by submitting its exact version, a complete changed health payload, and an optional
replacement source using the existing authenticated session, CSRF protection, and principal-bound
idempotency coordinate. A stale, draft, non-current, deactivated, wrong-kind, inaccessible, or already
being corrected parent MUST fail without a new child.

The server MUST strictly decrypt and validate the current health payload and protected source, allocate a
new report coordinate and lineage revision, and protect equivalent content under the child's contexts.
It MUST NOT reuse the parent's context-bound ciphertext, disclose plaintext to the browser for cloning,
or call a parser, model, OCR, or knowledge engine. The child starts as a non-current draft and, when no
replacement is submitted, retains a separately re-protected copy of the parent source. If its submitted
payload and effective source are both semantically identical to the parent, creation MUST conflict without
saving a child. Existing health draft PATCH semantics MUST allow later field changes and either retention
of the child's re-protected source or atomic replacement with another admitted source; a PATCH that would
make the public typed difference empty MUST conflict without changing the child.

Discarding the child MUST leave the parent current. A later attempt MAY use a higher revision number;
abandoned attempts do not become current facts.
Revision monotonicity applies to retained lineage rows. If the wife permanently deletes the trailing
discarded attempt under the deletion contract, a later attempt MAY reuse that now-absent tail number;
the system does not retain a separate revision allocator or tombstone.

#### Scenario: Family corrects a transcription while retaining the original

- **WHEN** an active spouse creates a correction from the exact current exam and later PATCHes only the
  structured fields
- **THEN** the child retains its separately protected copy of the reviewed source
- **AND** the parent remains current until the wife confirms the correction

#### Scenario: Family replaces the report image

- **WHEN** an active spouse PATCHes the correction draft with a valid replacement source and reviewed
  structured payload
- **THEN** the payload and new source replace the child's draft material atomically
- **AND** the predecessor's payload and source remain unchanged

### Requirement: Health correction confirmation MUST atomically apply a typed reviewed difference

The server MUST compute a health-schema typed difference between the strict predecessor and child
payloads, including exam date, age months, height/length, weight, optional head circumference, optional
tooth count, printed assessment, and optional follow-up date. It MUST separately indicate whether the
source changed without returning its fingerprint, ciphertext, or bytes.

Only the active wife/family steward MAY confirm a correction. The request MUST identify the child through
the route and carry its exact `expectedVersion` plus literal `reviewedCorrectionDiff: true`. The immutable
child `corrects_id`, rather than a separately supplied predecessor version, MUST identify the predecessor
for locking and current validation. Missing/false acknowledgement, a stale child version, an invalid edge,
a non-current predecessor, or a defensively detected empty payload/source difference MUST fail without mutation.

In one transaction, only the predecessor's current flag MUST become false while its confirmed status,
version, payload/source, confirmation provenance, and timestamps remain unchanged; the child MUST become
the lineage's only current confirmed health exam with the wife's confirmation provenance. Competing
confirmations MUST NOT produce two current records.

#### Scenario: Wife confirms corrected measurements

- **WHEN** the wife reviews the authoritative before/after measurement difference and submits the exact
  child version with `reviewedCorrectionDiff: true`
- **THEN** the predecessor current-flag handoff and child confirmation commit together
- **AND** the predecessor remains immutable, labelled correction history

#### Scenario: Source replacement is the only change

- **WHEN** the strict payload is unchanged but the correction contains a different admitted source
- **THEN** the typed review identifies the source change and MAY be confirmed after explicit review

#### Scenario: Child changes after review

- **WHEN** another edit advances the correction draft after the wife viewed its difference
- **THEN** the stale confirmation fails and the browser must load and review the new difference

### Requirement: Health measurement and latest selection MUST be current-only

Health measurement comparison and every latest-confirmed read for a new assistant request MUST admit
only `confirmed + is_current` rows. Correction drafts and non-current predecessors MUST remain labelled
history and MUST NOT enter the minimal provider projection. Ordering among independent current roots
continues to use the existing exam-date and deterministic tie-break rules.

Deactivating the current report in a corrected lineage MUST leave that lineage with no current report;
the system MUST NOT promote a predecessor. A latest selector MAY then choose an eligible current report
from another independent lineage, but it MUST NOT relabel that report as part of the corrected lineage.

#### Scenario: New correction becomes current

- **WHEN** a corrected health exam is confirmed
- **THEN** measurement comparison and latest-confirmed selection exclude its predecessor and admit the child

#### Scenario: Correction draft is not yet confirmed

- **WHEN** the household has a current parent and an active correction draft
- **THEN** measurement comparison and assistant context continue to use only the parent

#### Scenario: Corrected current exam is deactivated

- **WHEN** the wife deactivates the corrected current exam
- **THEN** that lineage contributes no measurement or latest-confirmed context
- **AND** no historical predecessor becomes active again

## ADDED Requirements

### Requirement: ASQ-3 correction lineage MUST preserve every confirmed revision

Every ASQ-3 row MUST expose one immutable lineage root, optional direct predecessor, positive lineage
revision number, and current flag under the same household and logical `asq3_report` /
`asq3-report/v1` discriminator. A root MUST identify itself, have no predecessor, and use revision one.
A correction MUST identify a predecessor in the same household and logical type and MUST retain that
predecessor's root. Each lineage MUST have at most one `confirmed + is_current` row.

Migration `0017` MUST make every pre-existing row its own root. It MUST NOT infer a correction from
questionnaire interval, assessment date, filename, source fingerprint, score similarity, lifecycle, or
creation order. A pre-existing confirmed row becomes current only within its own new lineage; draft and
superseded rows remain non-current.

#### Scenario: Two existing reports share an interval

- **WHEN** migration `0017` sees two existing 20-month ASQ-3 reports
- **THEN** each report becomes revision one of a different lineage regardless of matching dates or values
- **AND** no predecessor relationship is fabricated

#### Scenario: A correction remains within the ASQ logical type

- **WHEN** the repository creates a correction draft from an exact current ASQ-3 report
- **THEN** the child retains the parent's root and identifies that ASQ-3 report as its predecessor
- **AND** no health-exam row can be its root or predecessor

### Requirement: A current confirmed ASQ-3 report MUST create a protected correction draft

Either active spouse MUST be able to request a correction draft from an exact current confirmed ASQ-3
version by submitting the parent's exact version, a complete changed ASQ payload, and an optional
replacement source under the existing session, CSRF, and principal-bound idempotency boundaries. A draft,
non-current predecessor, deactivated report, wrong logical type, stale version, inaccessible coordinate,
or current report with another active correction draft MUST NOT create a child.

The service MUST decrypt and strictly validate the parent's structured payload and retained source in
bounded server memory, allocate a new report coordinate and lineage revision, and protect both again
under the child's report-specific PAF2 contexts. It MUST NOT copy context-bound ciphertext as the child,
return source plaintext merely to create the correction, or call OCR, Docling, generation, or a knowledge
engine. When no replacement is supplied, the new child MUST retain a separately re-protected copy of the
parent source. If both the submitted payload and effective source are semantically identical to the
parent, creation MUST conflict without saving a child. An exact retry of a non-empty correction MAY return
the same child; conflicting reuse MUST fail without another row.

The correction draft MUST remain editable only through the existing strict draft PATCH contract. A
PATCH without a source retains the child's already re-protected source; a PATCH with a source validates
and atomically replaces it. A PATCH that would make both payload and effective source identical to the
parent MUST conflict without changing the child. Discarding a correction draft MUST leave the parent current and MUST NOT
prevent a later correction attempt from receiving a higher lineage revision number.
Revision monotonicity applies to retained lineage rows. If the wife permanently deletes the trailing
discarded attempt under the deletion contract, a later attempt MAY reuse that now-absent tail number;
the system does not retain a separate revision allocator or tombstone.

#### Scenario: A spouse starts a correction without replacing the original

- **WHEN** an active spouse submits the exact version of a current confirmed ASQ-3 report, one changed
  business field, and no replacement source
- **THEN** one non-current correction draft is created with that changed payload and the validated source
- **AND** the new report uses newly protected payload/source containers bound to its own coordinate

#### Scenario: The selected report is already a predecessor

- **WHEN** a spouse asks to correct an ASQ-3 report that is no longer current
- **THEN** the request conflicts without selecting its current successor or creating another child

#### Scenario: A correction draft is abandoned

- **WHEN** either spouse discards the active correction draft
- **THEN** the original confirmed report remains the current report for that lineage
- **AND** no report value, trend row, or conversation binding is changed

### Requirement: ASQ-3 correction confirmation MUST use an authoritative typed difference

The service MUST compute an ASQ-specific typed difference from the strictly decoded predecessor and
child payloads. It MUST compare questionnaire interval, assessment date, notes, and each of the five
domains' score and source-reported result. It MUST separately state whether the retained source changed
without exposing source bytes, ciphertext, or keyed fingerprints. The browser MUST NOT be authoritative
for deciding which fields changed.

Only the active wife/family steward MAY confirm a correction. The strict request MUST identify the child
through the route, contain its exact `expectedVersion`, and contain literal `reviewedCorrectionDiff: true`.
The immutable child `corrects_id`, rather than a separately supplied predecessor version, MUST identify
the predecessor for locking and current validation. Confirmation MUST reject a missing/false
acknowledgement, stale child, a predecessor that is no longer current confirmed, an invalid edge, or a
defensively detected empty payload-and-source difference.

One transaction MUST change only the predecessor's current flag to false, preserving its confirmed status,
version, payload/source, confirmation provenance, and timestamps, and make the child the only confirmed
current report in the lineage with the wife's confirmation provenance. A failure MUST change neither row. An exact committed
retry MAY return the completed transition; a competing correction MUST NOT create a second current child.

#### Scenario: Wife confirms a reviewed score correction

- **WHEN** the wife reviews a non-empty five-domain typed difference and confirms the exact child version
  with `reviewedCorrectionDiff: true`
- **THEN** the predecessor becomes non-current correction history and the child becomes current confirmed
- **AND** the predecessor current-flag handoff and child lifecycle transition commit atomically

#### Scenario: Confirmation view became stale

- **WHEN** the child was edited or the predecessor ceased to be current after the difference was shown
- **THEN** confirmation fails without applying the old acknowledgement or partially switching current

#### Scenario: An empty correction is submitted

- **WHEN** a correction create or PATCH would leave its payload and effective source semantically identical
  to the predecessor
- **THEN** the mutation is rejected and no empty correction draft is saved

### Requirement: ASQ-3 active comparisons MUST use current confirmed revisions only

The ASQ-3 trend matrix and any new report selector MUST include only rows that are both confirmed and
current. A correction draft and every non-current predecessor MUST remain visible only as labelled
history. Current confirmed roots for independent same-stage reassessments MUST remain separate trend
rows; lineage MUST NOT turn reassessment deduplication into a product rule.

Deactivating a current corrected report MUST leave its lineage without a current report. The system MUST
NOT reactivate a predecessor automatically.

#### Scenario: Corrected report replaces its predecessor in the trend

- **WHEN** a correction becomes current confirmed
- **THEN** the trend contains the child and excludes its predecessor
- **AND** the history retains both revisions and their correction relationship

#### Scenario: Two independent same-stage lineages are current

- **WHEN** two independently created 24-month reports are current roots
- **THEN** both remain distinct trend rows even if one has values similar to the other

#### Scenario: Current corrected report is deactivated

- **WHEN** the wife deactivates the current corrected ASQ-3 report
- **THEN** no report from that lineage is included in future trend or new-report selection
- **AND** the older predecessor is not restored

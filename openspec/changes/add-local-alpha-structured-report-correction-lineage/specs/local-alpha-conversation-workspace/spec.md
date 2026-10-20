## ADDED Requirements

### Requirement: New structured-report context MUST resolve current confirmed revisions only

Every new ASQ-3 selection and every new health-exam latest lookup MUST require a report that is both
confirmed and current at the authorization/read boundary. Correction drafts, discarded attempts,
deactivated records, and corrected predecessors MUST NOT enter generation input. A correction becoming
current MUST affect only subsequent reads; lineage metadata, typed differences, source material, and
internal coordinates MUST NOT be added to the existing minimal provider projections.

If confirmation races with report resolution, the request MUST either read the exact still-current
revision under the existing consistency boundary or fail closed and require a new selection/read. It
MUST NOT combine predecessor values with successor provenance or silently substitute a successor after
the user's exact ASQ-3 selection was admitted.

#### Scenario: New ASQ-3 conversation starts after a correction

- **WHEN** a member opens a new conversation and selects an ASQ-3 report after its correction was confirmed
- **THEN** only the current successor is selectable and the provider receives its existing minimal projection
- **AND** no lineage or difference metadata is disclosed

#### Scenario: Health question runs while a correction draft exists

- **WHEN** a current health exam has an unconfirmed correction draft
- **THEN** the new health-context lookup may still use the current parent
- **AND** it does not use or reveal the draft

#### Scenario: Correction confirmation wins the selection race

- **WHEN** the selected predecessor becomes non-current before exact ASQ-3 first-turn admission completes
- **THEN** that admission fails without automatically selecting the successor or sending either report

### Requirement: Historical exact report provenance MUST survive correction unchanged

Persisted turns MUST retain the exact report ID, report version, answer-time disclosure/use state, and
bounded display provenance originally committed. Confirming a correction MUST NOT rewrite old turns,
replace their source coordinate with the successor, infer lineage for legacy turns, or represent a new
current report as the source of an old answer.

History for an old ASQ-3-bound conversation remains readable after its report becomes a corrected
predecessor. Any new bound continuation that requires that no-longer-current exact report MUST fail
closed under the existing inactive-source behavior; it MUST NOT drop the binding or follow the successor.
The user must explicitly select the current report in a new eligible flow. Historical health provenance,
when present, follows the same no-rewrite rule; turns that predate exact provenance remain unknown rather
than being backfilled from current lineage.

#### Scenario: Old answer used the corrected predecessor

- **WHEN** a member reloads an answer saved before its ASQ-3 or health report was corrected
- **THEN** the answer continues to display its original exact report/version provenance
- **AND** the UI may state that the source is now historical without claiming the successor supported it

#### Scenario: Bound ASQ-3 conversation continues after correction

- **WHEN** a member sends another report-bound turn after the exact bound report became non-current
- **THEN** generation fails closed and no successor, similar report, or unbound context is substituted

#### Scenario: Legacy turn has no report provenance

- **WHEN** a pre-provenance turn is read after lineage migration
- **THEN** its report provenance remains unknown
- **AND** the service does not infer a root, predecessor, or current successor from present records

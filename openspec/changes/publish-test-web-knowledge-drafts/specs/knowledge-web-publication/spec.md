## ADDED Requirements

### Requirement: Publish a saved reference and cite its version

The isolated Web deployment SHALL allow an authorized administrator to publish a saved PostgreSQL draft to the configured AnythingLLM workspace. A retrieved passage SHALL be attributable to the confirmed version in the member’s conversation.

#### Scenario: Publish and cite

- **WHEN** the administrator confirms a first publication and the intended document is verified in the selected workspace
- **THEN** the catalog records its indexed version and the conversation can use a matching passage with the document title and version
- **AND** restarting the catalog and Web preserves the binding and the stored conversation retains its reference

#### Scenario: Recover an uncertain publication result

- **WHEN** a submission is interrupted after the catalog records the attempt
- **THEN** a subsequent check can confirm an exact, uniquely identified and attached document in the original workspace without resending it
- **AND** missing, ambiguous or unverified results leave the pending version ineligible for citations

#### Scenario: Respect the first-publication boundary

- **WHEN** the user lacks administrator authority or publication consent, the version is stale, or the source already has a different current or pending version
- **THEN** the request cannot replace that version or initiate an unauthorized upload
- **AND** enabling draft-only or read-only access does not grant publication rights

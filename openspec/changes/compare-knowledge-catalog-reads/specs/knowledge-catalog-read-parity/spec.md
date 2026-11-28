## ADDED Requirements

### Requirement: Compare knowledge reads at a frozen revision

The operator SHALL be able to compare a designated private file catalog and its bound PostgreSQL catalog using the same read projections as Web. The comparison SHALL operate without upgrading legacy catalogs, collecting files, modifying database rows or contacting an external service.

#### Scenario: Verify Web reads

- **WHEN** the catalogs have the expected revision
- **THEN** the command compares the ordered public version list, governance state, download outcome, returned filename, media type and original bytes
- **AND** it exercises citation lookups with document names from both sides in their bound workspace and in other scopes, including ineligible versions and unknown names
- **AND** the existing Web member authorization still determines downloads and management capabilities

#### Scenario: Report stable differences

- **WHEN** public fields, ordering, availability, readable contents or resolved citations differ
- **THEN** the report names the affected version and field without exposing titles, filenames, lookup strings, digests, credentials or document content
- **AND** retained originals that fail verification on one or both sides prevent a match

#### Scenario: Reject a stale observation

- **WHEN** a catalog revision differs from the operator's expectation, or a previously observed source changes during the comparison
- **THEN** the report requires a fresh run and discards provisional differences

#### Scenario: Preserve the operational boundary

- **WHEN** the operator runs the command with an invalid configuration, storage binding or database identity
- **THEN** the command fails without declaring a match and existing Web service and files remain available

## ADDED Requirements

### Requirement: Publish a contract for each versioned operation

The repository SHALL provide an OpenAPI document describing the existing backend operations under their canonical `/v1` paths. Generation SHALL use the registered route schemas and work offline without family data or service credentials.

#### Scenario: A developer looks up an operation

- **WHEN** a developer looks up a registered method and path, including an operation enabled only in a specific mode
- **THEN** the document describes that operation once under its versioned client path and identifies its path parameters, supported request and response shapes as applicable
- **AND** an original-file download describes its binary success representation and JSON errors

### Requirement: Keep the client declarations and server contract in sync

The project SHALL derive TypeScript declarations from its OpenAPI document and verify both generated artifacts against their checked-in SHA-256 digests in CI and provide the verified files for download.

#### Scenario: A route changes without regenerated artifacts

- **WHEN** a change to a documented route or schema changes the generated document or declarations, or either pinned digest is stale
- **THEN** the contract check fails until the checked-in digests match the generated files

#### Scenario: A developer regenerates the same server revision

- **WHEN** a developer runs the documented generation command twice at the same revision with locked dependencies
- **THEN** the generated artifacts are identical and the contract check succeeds

## ADDED Requirements

### Requirement: Import a verified knowledge catalog into PostgreSQL

A deployment operator SHALL be able to import a frozen public-reference catalog using its catalog identity, expected revision, independent manifest digest and field keys. Import SHALL retain metadata and exact references to independently stored ciphertext before acknowledging success.

#### Scenario: Import and retry

- **WHEN** the same valid snapshot is imported twice into the same database and object directory
- **THEN** the second operation verifies the persisted metadata and authenticates the objects again, and leaves one copy of each original
- **AND** an unexpected digest, revision, storage binding, missing block or conflicting catalog fails without replacing an accepted catalog

#### Scenario: Import is interrupted

- **WHEN** an import fails before the database commits
- **THEN** the database exposes no partial catalog and a retry may adopt a complete matching object directory only after validating its binding and contents

### Requirement: Preserve knowledge lifecycle and recovery

The database catalog SHALL retain the governance flag, ordered version history, publication and cleanup attempts, original sharing and current revision. Operators SHALL be able to reconstruct a private v2 directory from the database and its encrypted object store after removing the transfer bundle.

#### Scenario: Restore references and pending work

- **WHEN** the restored catalog is opened with the existing knowledge service
- **THEN** the same active versions are eligible for citation in the same workspace, released originals stay absent, and pending or withdrawn versions preserve their recorded state
- **AND** migration and restoration make no knowledge-engine or model requests

#### Scenario: Release an original

- **WHEN** a version releases a shared original
- **THEN** surviving references keep the original and its registered parts accessible
- **AND** the last release registers each exact object version for cleanup in the same transaction

#### Scenario: Respect operational boundaries

- **WHEN** application, issuer or maintenance roles access the catalog directly
- **THEN** access is denied
- **AND** downgrading a populated catalog or using the report-only backup procedure for it is refused

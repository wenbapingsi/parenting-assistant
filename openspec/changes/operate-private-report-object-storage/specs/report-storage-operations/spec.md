## ADDED Requirements

### Requirement: Publish originals through a private service

The Web deployment SHALL support an explicitly bound local writer for ASQ-3 and health-exam originals using the existing authorized member transaction.

#### Scenario: Resume a previously interrupted upload

- **WHEN** a member retries an interrupted upload using the bound service
- **THEN** the journal reuses the original object and the requesting member publishes the verified reference

#### Scenario: Reject a missing or mismatched writer

- **WHEN** the configured service is unavailable or belongs to another deployment
- **THEN** startup or the write fails without creating an inline replacement

### Requirement: Restore a consistent database and object snapshot offline

The operator SHALL be able to capture the dedicated database and its associated encrypted files and restore them to a new isolated PostgreSQL 17 cluster.

#### Scenario: Back up pending and referenced objects

- **WHEN** the backup captures the database and object namespace
- **THEN** the database snapshot, registered versions and existing pending objects share a write boundary and a digest-bound manifest

#### Scenario: Verify an isolated restore

- **WHEN** the operator supplies the expected manifest digest and a new private destination
- **THEN** the tool restores and verifies the database contract and exact encrypted files and leaves the target stopped pending subsequent deletion replay and key verification
- **AND** a mismatched digest, missing required object, or existing target prevents acceptance

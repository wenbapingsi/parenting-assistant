## ADDED Requirements

### Requirement: Capture an authoritative cutoff for a specific backup

The operator SHALL be able to capture a consistent later report inventory and completed household purge evidence bound to a v2 backup.

#### Scenario: Confirm source identity

- **WHEN** a checkpoint is requested
- **THEN** capture requires the same primary cluster identity, timeline, database and schema, a non-earlier WAL position, and complete visibility at a stable read boundary
- **AND** an incomplete household stop/purge state or a legacy backup without an origin is rejected

### Requirement: Replay deletions in an isolated restore

The restore SHALL keep only backup report incarnations present at the checkpoint and retire unpublished backup intents. A completed household purge SHALL use the existing maintenance watermark.

#### Scenario: Individual report deleted or recreated

- **WHEN** an old report is absent from the trusted cutoff, including when its ID was reused for a different creation
- **THEN** its archived record and associated object are removed from the restored active dataset
- **AND** surviving reports retain their backup versions, and staged uploads cannot publish after recovery

#### Scenario: Household purged

- **WHEN** the checkpoint includes a completed purge for a supported household
- **THEN** the maintenance operation replays the exact watermark and verifies the stored receipt, zero report rows and zero report objects

#### Scenario: Validate surviving originals

- **WHEN** an independent keyring is supplied for recovery
- **THEN** the authorized source read path authenticates each surviving original, and a wrong key or damaged source prevents a successful verification receipt
- **AND** zero originals is reported separately, and the restored cluster stays offline

#### Scenario: Unverified evidence

- **WHEN** a supplied checkpoint has the wrong digest, origin or backup binding
- **THEN** no successful recovery receipt is published for that attempt

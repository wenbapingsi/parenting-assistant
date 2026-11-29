## ADDED Requirements

### Requirement: Recoverable report prefill and filing

The system SHALL allow the submitting member to review local parsing results within the receipt deadline and file a validated ASQ-3 or health-exam draft referencing the exact uploaded original.

#### Scenario: A worker processes a confirmed receipt

- **WHEN** the worker presents the current attempt and lease for the confirmed source version
- **THEN** the local custodian verifies the original and commits allowed fields and optional page numbers atomically with task completion
- **AND** a mismatched classification or absence of useful fields leaves manual entry available

#### Scenario: A member returns and saves an edited form

- **WHEN** the member submits the reviewed fields and current version twice
- **THEN** both submissions identify the same draft and downloading its original returns the uploaded bytes
- **AND** a subsequent request with different fields conflicts

#### Scenario: A late worker or member loses access

- **WHEN** the lease, source, review window or member authority is no longer valid
- **THEN** the ineligible operation cannot publish a candidate or file a draft

#### Scenario: The family moves to another host

- **WHEN** the verified backup, encryption keys and objects are restored on the destination
- **THEN** the member can resume the pending review with the same candidate and original version

## ADDED Requirements

### Requirement: Publish a verified original atomically

The service SHALL support optional object-backed ASQ-3 and health-exam uploads while preserving the existing member permissions and business versions.

#### Scenario: Retry after a lost upload response

- **WHEN** the member retries with the original input
- **THEN** the service reconciles the reserved key and publishes its verified ciphertext once
- **AND** changed input conflicts with the pending operation

#### Scenario: Replace a draft or inherit a source

- **WHEN** a member replaces an original at its expected report version and source generation
- **THEN** only the winning business transaction publishes a new reference and queues the displaced version
- **AND** a correction inheriting the original uses a fresh object protected for the new report

### Requirement: Recover or retire exact versions

The service SHALL distinguish releasing a reference from physically removing its exact version.

#### Scenario: Report deletion or household purge

- **WHEN** an authorized deletion commits
- **THEN** the deleted original is inaccessible to members and the private worker can reclaim its retired version after a retry

#### Scenario: Reverse transfer

- **WHEN** maintenance restores a referenced original
- **THEN** it verifies the immutable version, authenticates the container against the original identity, and restores the database bytes without changing the business version

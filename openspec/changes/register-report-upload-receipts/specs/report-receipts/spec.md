## ADDED Requirements

### Requirement: Scoped custody of a received report

The database SHALL bind an upload to one household, submitting member and immutable input. It SHALL commit the verified original reference and a unique local parsing job together.

#### Scenario: Confirmation is retried

- **WHEN** the same member confirms the same verified original twice
- **THEN** both confirmations return the same job and the family report list is unchanged

#### Scenario: A member reuses a request for a different file

- **WHEN** an existing operation identifier is presented with a different input fingerprint
- **THEN** the database rejects the request and preserves the original receipt

#### Scenario: A household is cleared before physical cleanup

- **WHEN** the household is purged while a receipt owns a staged or published object
- **THEN** the receipt and job are removed and cleanup retains the storage coordinates required to reconcile the exact version

#### Scenario: A family is moved between hosts

- **WHEN** a pending upload or unacknowledged cleanup exists
- **THEN** the transfer blocks until the source is reconciled and includes the verified final objects for receipts still awaiting review

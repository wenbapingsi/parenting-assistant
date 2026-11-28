## ADDED Requirements

### Requirement: Retrieve the authorized original

The service SHALL resolve the original for the requesting member and current report version before downloading or inheriting an ASQ-3 or health-exam original.

#### Scenario: Authoritative PostgreSQL original

- **WHEN** a guardian downloads an inline original
- **THEN** the service returns the verified original using the existing download endpoint without a configured object store

#### Scenario: Authoritative object version

- **WHEN** a guardian downloads or inherits an object-backed original
- **THEN** the service reads its exact object version from the deployment binding for that household and verifies the ciphertext and original fingerprint
- **AND** an inherited correction protects the file using the new report identity

#### Scenario: Missing or mismatched object

- **WHEN** the exact object cannot be read or verified, or the household lacks a matching deployment binding
- **THEN** the operation fails without returning retained PostgreSQL bytes or creating an incomplete correction

#### Scenario: Request that does not require original access

- **WHEN** a member lists report metadata or an authorized caregiver supplies a new file for a correction
- **THEN** the service can complete the operation without accessing the parent original
- **AND** a caregiver requesting a download is denied before any object read

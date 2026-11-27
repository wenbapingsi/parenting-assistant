## ADDED Requirements

### Requirement: Resolve the field keyring once at startup

The service SHALL obtain one validated field keyring at startup. Local installations SHALL use the existing seven-file configuration. A synthetic composition MAY inject an encrypted keyring envelope and a KMS that authenticates the configured wrapping key and purpose.

#### Scenario: Start with the existing local configuration

- **WHEN** an existing installation starts with its valid seven private files
- **THEN** the service uses the existing field keyring without changing the operator configuration or rewriting stored data

#### Scenario: Resolve an envelope in a synthetic installation

- **WHEN** a synthetic installation supplies a valid envelope and precisely the six remaining private files
- **THEN** startup unwraps the keyring once and applies the same validation and cross-purpose key separation as the local file path
- **AND** later field reads and writes do not contact KMS

#### Scenario: Refuse unusable keys before serving

- **WHEN** the configured source fails, an envelope fails authentication, a required key reference is missing, or the directory contains an unexpected file
- **THEN** startup fails with a sanitized error and neither generates replacement keys nor falls back to another source
- **AND** temporary plaintext buffers owned by the loader are cleared on failure as well as after successful consumption

### Requirement: Preserve previously encrypted records and fingerprints

The service SHALL preserve PAF2 envelope authentication, field context and purpose-specific keyed fingerprints for the same keyring regardless of source.

#### Scenario: Switch sources and switch back

- **WHEN** both sources supply the same historical and active encryption keys and the same fingerprint key and identifiers
- **THEN** each can read a fixed pre-change PAF2 record and records newly written with the other source
- **AND** the original fingerprint is reproduced for the same input and purpose

#### Scenario: Refuse to decrypt with another context or an unknown key

- **WHEN** the reader receives a record for a different field context or with an unknown historical key identifier
- **THEN** decryption fails without trying other keys or changing the record

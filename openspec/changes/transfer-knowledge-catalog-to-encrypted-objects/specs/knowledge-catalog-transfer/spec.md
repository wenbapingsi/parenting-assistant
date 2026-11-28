## ADDED Requirements

### Requirement: Transfer a frozen knowledge catalog

An operator SHALL be able to read a stopped v1 or v2 knowledge catalog and transfer its referenced originals and complete normalized metadata to a fresh private collection.

#### Scenario: Preserve catalog history and source sharing

- **WHEN** multiple versions or distinct legacy object names refer to the same original bytes
- **THEN** every referenced legacy file is checked and one encrypted copy of the content is transferred
- **AND** the encrypted index preserves all versions, revisions, catalog governance, source availability, engine bindings, publication attempts and cleanup states, including source-free tombstones

#### Scenario: Protect encrypted contents

- **WHEN** a catalog or original spans multiple chunks
- **THEN** each chunk SHALL be authenticated in its own catalog, record, purpose and sequence before a successful write receipt
- **AND** public object names and the manifest SHALL contain no plaintext titles, filenames, source hashes or engine identifiers

### Requirement: Restore a new directory for the existing knowledge service

Restoration SHALL require the expected catalog identity, independently retained manifest digest and matching field keys. The source and any existing destination SHALL be preserved.

#### Scenario: Preserve retrieval and publication behavior

- **WHEN** a verified bundle is restored
- **THEN** the resulting v2 catalog reopens through the ordinary interface with the same originals and citation eligibility, target bindings and pending work
- **AND** export and restore perform no external knowledge-engine or model calls

#### Scenario: Fail an incomplete transfer

- **WHEN** the source changes during observation, or a required file, digest, key, object binding or version does not match
- **THEN** the operation SHALL fail without publishing an accepted output

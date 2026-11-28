## ADDED Requirements

### Requirement: Resolve the authorized original for one report version

The database SHALL resolve a source for an ASQ-3 or health-exam report only when the caller has existing source-read authority for that household and supplies the current report version and document type.

#### Scenario: Read a report after upgrading its database

- **WHEN** an authorized guardian resolves a historical report at its current version after migration 0028
- **THEN** the lookup identifies PostgreSQL as the source at generation zero
- **AND** the normal download returns the original bytes and the report keeps its existing business version

#### Scenario: Locate a registered object

- **WHEN** an authorized guardian resolves a report at its current version with a valid object registration
- **THEN** the database returns its registered source generation, backend, namespace, key, object version, ciphertext format, length and SHA-256
- **AND** a client requesting the legacy database bytes receives no original

#### Scenario: Decline unauthorized or stale lookup

- **WHEN** a caregiver or another household requests the source, or a guardian supplies a stale version or a different report type
- **THEN** the lookup returns no source bytes or object location

### Requirement: Preserve source registration during migration

The database SHALL confine registration to the private database boundary and preserve registered object identities through attempted downgrade.

#### Scenario: Protect a registered location

- **WHEN** the application runtime connects with its ordinary database role
- **THEN** the role cannot select, create, change or delete object registrations directly

#### Scenario: Preserve an object until cleanup can be coordinated

- **WHEN** an existing client tries to replace the source of an object-backed report or delete the registered report
- **THEN** the database rejects the mutation and preserves the object registration

#### Scenario: Downgrade with an object registration

- **WHEN** migration 0028 is reversed while the registry contains an object source
- **THEN** the downgrade fails and preserves the registration

#### Scenario: Downgrade with only PostgreSQL sources

- **WHEN** migration 0028 is reversed with an empty registry
- **THEN** the previous raw-source lookup and its permissions remain available for existing reports

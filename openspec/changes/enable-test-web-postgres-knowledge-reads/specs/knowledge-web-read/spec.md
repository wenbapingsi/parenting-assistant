## ADDED Requirements

### Requirement: Select a read-only knowledge source for test Web

An operator SHALL be able to select the default file catalog or a specific PostgreSQL catalog and revision for an isolated local administrator Web deployment. The PostgreSQL service SHALL confine its credentials and encryption keys to the reader process.

#### Scenario: Browse and download

- **WHEN** an active member requests the knowledge library in PostgreSQL mode
- **THEN** the normal Web endpoints return the ordered public versions and permit downloads of retained originals after validating the bound version and bytes
- **AND** the page identifies the read-only PostgreSQL source, the knowledge inbox shows the same catalog’s tasks as view-only, and catalog mutations are refused before external side effects

#### Scenario: Govern citations with the selected catalog

- **WHEN** the preview or conversation receives knowledge-engine results
- **THEN** the selected catalog enforces the existing governance, workspace and alias eligibility rules, with a fresh read after the provider returns
- **AND** administrator changes to the knowledge engine continue to respect existing protected workspaces

#### Scenario: Handle unavailable storage

- **WHEN** the reader, binding, current revision or requested retained original cannot be validated
- **THEN** the affected operation fails without using a file version or admitting unchecked citations

#### Scenario: Switch back to the default source

- **WHEN** the operator selects file mode and restarts the test Web process
- **THEN** the existing file catalog supplies the lists, originals and normal maintenance operations without requiring the PostgreSQL reader

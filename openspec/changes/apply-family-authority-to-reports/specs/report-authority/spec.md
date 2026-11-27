## ADDED Requirements

### Requirement: Authorize report operations by active family role

Both report types and API prefixes SHALL authorize each request using the active member of the target household. Family roles SHALL govern report privileges independently of system administration.

#### Scenario: Confirm or deactivate a report

- **WHEN** the primary or co-guardian confirms a saved draft using its current version, including a reviewed correction
- **THEN** the report is confirmed according to the existing version and lineage rules
- **AND** either guardian may deactivate a currently confirmed report

#### Scenario: Different guardians confirm successive versions

- **WHEN** one guardian confirmed the original report and the other guardian confirms a reviewed correction at the expected version
- **THEN** the correction becomes the current report and records the second guardian as its confirmer
- **AND** the previous version retains its original confirmer and confirmation time

#### Scenario: Maintain or remove a shared record

- **WHEN** an active household member edits the structured fields of a shared draft
- **THEN** the draft may be updated at the expected version
- **AND** only the primary guardian can discard a saved draft or permanently delete an eligible report, subject to the existing deletion confirmation and lineage constraints

### Requirement: Separate new uploads and stored originals

The system SHALL accept uploads and OCR previews from active members under existing consent rules. Only a guardian of the owning household SHALL be able to retrieve a saved original or create a correction that reuses it.

#### Scenario: Caregiver corrects an issued report

- **WHEN** the caregiver supplies a new file and a valid correction for a current report
- **THEN** the system can save a correction draft pending guardian review
- **AND** a correction without a new file and a request to download the saved file are both denied

#### Scenario: Select a replacement file while editing

- **WHEN** a member supplies a new original through the report form or the shared intake view
- **THEN** the form retains the existing structured fields and manual edits for review, and submits the selected file with the correction

#### Scenario: Read originals from PostgreSQL

- **WHEN** the application retrieves a stored original
- **THEN** PostgreSQL authorizes the active household, guardian, report identifier and document type before releasing its ciphertext
- **AND** the runtime role cannot fetch the original ciphertext directly through its ordinary table read privilege

### Requirement: Report authorized actions to Web clients

The health and ASQ-3 collections SHALL return independent permissions for editing, reading originals, both correction modes, discarding, confirmation, deactivation and deletion. The Web UI SHALL combine these grants with the current report lifecycle and revision.

#### Scenario: Visit the report library and review inbox

- **WHEN** a co-guardian switches accounts and opens a saved draft
- **THEN** the report and its review item permit confirmation while withholding discard and permanent deletion
- **AND** a caregiver can view the structured data and has no confirmation action

### Requirement: Upgrade without changing existing report evidence

Migration 0020 SHALL apply to the exact 0019 predecessor, maintain forced household row isolation and preserve reports, original files and correction history.

#### Scenario: Upgrade or replay a compatible installation

- **WHEN** an operator upgrades a validated 0019 installation, then repeats the upgrade
- **THEN** the first run applies 0020, the second applies no migration, and existing identifiers, source data, revision links and confirmation state remain intact

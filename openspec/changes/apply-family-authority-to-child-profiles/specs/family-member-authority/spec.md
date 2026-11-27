## ADDED Requirements

### Requirement: Persist member authority independently of family relationship

The system SHALL store one family role and a separate system administrator flag for each member. Only active members of an active household SHALL have access to child profiles.

#### Scenario: Upgrade an existing household

- **WHEN** the operator upgrades a compatible 0018 household
- **THEN** the wife becomes the primary guardian, the husband becomes a co-guardian with system administration, and existing identifiers, membership status and profile history are preserved
- **AND** repeating the migration applies zero migrations

### Requirement: Authorize each child profile operation

Both API prefixes and the management UI SHALL distinguish editing identity from editing observations, confirmation, deactivation and discarding a saved draft. Only the primary guardian SHALL be able to initialize or change the nickname and birth date or discard a saved draft.

#### Scenario: Confirm a draft created by the primary guardian

- **WHEN** the co-guardian submits the current draft version for confirmation
- **THEN** that version can become active without changing its identity fields
- **AND** the co-guardian can deactivate the confirmed version

#### Scenario: Record observations

- **WHEN** an authorized member updates observations against a matching profile version
- **THEN** the operation preserves the server's saved identity
- **AND** attempts to update identity through an observation or confirmation request are rejected

#### Scenario: Show a pending child profile review

- **WHEN** a guardian reads a child profile review item
- **THEN** the API reports that the guardian may confirm a profile, independently of report lifecycle permissions

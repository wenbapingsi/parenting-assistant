## ADDED Requirements

### Requirement: Maintain daily records across household members

The service SHALL authorize each operation against the active member and household using the persisted family role. Play and reading events SHALL continue to require a confirmed child profile and a valid date. Assisted intake SHALL retain existing provider and consent requirements.

#### Scenario: Caregiver revises a shared record

- **WHEN** a caregiver in the same household edits another member's journal, toy or book information, ability link, challenge, goal or activity event at the current version
- **THEN** the service permits the ordinary edit and preserves its creator
- **AND** a stale version or an inactive membership cannot update it

### Requirement: Authorize lifecycle decisions independently from deletion

Only the primary guardian SHALL archive or restore journals, toys and books, retire a challenge or reading goal, or delete a single toy ability link. Either guardian SHALL be able to delete eligible journals, toys, books, challenges, goals or events subject to existing version, reference, lifecycle and confirmation requirements.

#### Scenario: Co-guardian corrects a mistaken entry

- **WHEN** the co-guardian explicitly deletes an eligible play event, reading event or parent resource at its current version
- **THEN** deletion is permitted, including the existing confirmed cascade when deleting a parent resource
- **AND** the same member cannot archive, restore, retire a goal or challenge, or remove a standalone ability link

#### Scenario: Caregiver opens the library or journal

- **WHEN** a caregiver requests a collection or detail on either API prefix
- **THEN** the response exposes individual permissions used by the Web UI to permit editing and withhold deletion and lifecycle controls
- **AND** direct deletion or lifecycle requests also fail

### Requirement: Preserve existing growth records on upgrade

Migration 0021 SHALL enforce the new boundaries in the database and retain forced household isolation, encrypted content, authorship and revisions of existing records.

#### Scenario: Upgrade a household with recorded activities

- **WHEN** a validated 0020 installation is upgraded and the migration command repeats
- **THEN** exactly one migration is applied initially and zero on replay
- **AND** existing journals, resources, links and events retain their data

## ADDED Requirements

### Requirement: The resource workspace exposes lifecycle and holding state independently

The local Web workspace SHALL display resource lifecycle and physical holding state as separate
concepts. Its default resource view SHALL load both active and archived records, SHALL allow an
independent holding-state filter, and SHALL apply household search to the complete bounded collection
rather than only the first visible page.

#### Scenario: Search finds a transferred archived copy

- **GIVEN** a matching gifted resource is archived and sorts beyond the first ordinary list page
- **WHEN** the member searches without narrowing lifecycle or holding state
- **THEN** the matching resource is visible with both states
- **AND** selecting either state filter narrows the result independently

#### Scenario: A member identity changes

- **WHEN** the active member signs out or another account is activated
- **THEN** the workspace clears resource search text, state filters, duplicate review, drafts tied to
  the old session, and pending create attempts
- **AND** no old household query text is applied to the new household view

### Requirement: Duplicate review preserves the current create intent

The local Web workspace SHALL bind duplicate preflight and create to one in-memory attempt. Opening an
existing candidate SHALL NOT discard the unsaved draft or attempt key. The workspace MUST stop between
preflight and create when the session generation, CSRF binding, or resource operation generation changes.

#### Scenario: Review an existing record and return to the draft

- **GIVEN** preflight returns a duplicate candidate for a new resource draft
- **WHEN** the member opens the existing record and then returns to the create view
- **THEN** the draft and its original attempt key remain available
- **AND** create is sent only after the member explicitly confirms “仍然新增”

#### Scenario: Account changes while preflight is pending

- **GIVEN** duplicate preflight is waiting for a response
- **WHEN** the active session changes before that response arrives
- **THEN** the stale operation does not send a create request
- **AND** it cannot clear, refresh, or overwrite the new session's resource state

#### Scenario: A stale duplicate confirmation is rejected

- **GIVEN** the member submits confirmation for the displayed candidate snapshot
- **WHEN** create rejects it because the candidate snapshot has changed
- **THEN** the workspace clears the old confirmation and refreshes the candidates using the same attempt key
- **AND** it retains the draft and waits for a new explicit action before retrying create

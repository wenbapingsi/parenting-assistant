## ADDED Requirements

### Requirement: WebUI SHALL make the per-turn analysis target explicit and reversible

Active toy and book details SHALL offer “让助手分析”. Selecting it SHALL show a current-analysis-object
control next to the composer with kind, display label, and version, and SHALL allow cancellation before a
turn. The selection SHALL remain browser-memory only, SHALL stay frozen for an unknown-outcome retry, and
SHALL be cleared after a successful response, logout, expiry, conversation switch, identity switch,
successful archive/delete of that resource, or a server stale-target response.

#### Scenario: Member chooses a book and sends a follow-up

- **WHEN** the member selects an active book from its detail and sends a turn
- **THEN** the composer visibly identifies the selected book and version
- **AND** only that turn's request carries the exact target
- **AND** changing or cancelling the target invalidates any pending retry identity

#### Scenario: Account changes while a detail request is in flight

- **WHEN** the member changes identity before source navigation finishes
- **THEN** the old target and late detail result are discarded
- **AND** no old-account resource label or detail is rendered for the new identity

### Requirement: Saved resource sources SHALL navigate to authenticated current details

Each saved child-resource source SHALL offer a local action that reopens its current authenticated toy or
book detail without displaying the internal ID. The page SHALL highlight adopted events that still exist.
If the current version differs, it SHALL distinguish current and cited versions; if the resource is gone
or inaccessible, it SHALL retain the saved source label/date display and report that current detail cannot
be opened.

#### Scenario: Source still exists at the cited version

- **WHEN** a member opens a source from a historical answer and the exact current detail is readable
- **THEN** the correct toy/book tab and detail are opened
- **AND** the adopted events present in the current detail are highlighted

#### Scenario: Source was deleted

- **WHEN** the current-principal detail API no longer returns the cited resource
- **THEN** the page does not search for a same-name replacement
- **AND** it reports the detail as unavailable while retaining the encrypted historical label and dates

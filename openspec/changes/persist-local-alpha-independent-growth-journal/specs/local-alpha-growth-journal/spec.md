## Purpose

Define independently persisted, encrypted, and maintainable dated growth-journal observations for the
supervised local Alpha without silently rewriting legacy child-profile history.

## ADDED Requirements

### Requirement: Growth-journal entries MUST be independent household records

Each native growth-journal entry MUST have its own UUIDv7 coordinate, optimistic version, lifecycle,
observation date, protected payload, creator, and timestamps. The protected payload MUST contain only the
observation date, ordered interests, and routine notes. Creating or mutating an entry MUST NOT create,
replace, confirm, or retire a child-profile revision.

#### Scenario: A spouse records a new stage

- **WHEN** an active spouse saves a valid dated interests-and-routine observation for a child with a
  confirmed profile
- **THEN** the system creates one active native journal entry and leaves the profile version unchanged

#### Scenario: Stable identity is edited later

- **WHEN** the family edits or confirms nickname or birth date through the profile lifecycle
- **THEN** existing native journal IDs, versions, payloads, lifecycle states, and count remain unchanged

### Requirement: Both active spouses MUST be able to maintain low-risk observations

Either active husband or wife MUST be able to create, edit, archive, restore, and explicitly permanently
delete a native entry. Create MUST be member-bound and idempotent. Update and lifecycle operations MUST
compare the exact current version. Archived entries MUST NOT be edited before restoration.

#### Scenario: Husband edits an observation

- **WHEN** the active husband submits a valid update for the exact active entry version
- **THEN** the entry advances by one version without entering wife confirmation

#### Scenario: A stale edit is submitted

- **WHEN** another operation has already advanced the entry version
- **THEN** the stale mutation conflicts and the current entry remains unchanged

#### Scenario: Permanent deletion is acknowledged

- **WHEN** an active spouse submits the exact version and literal permanent-deletion acknowledgement
- **THEN** only that native row is removed from the active database relation

### Requirement: Observation dates MUST be bound to confirmed identity

Create and update MUST require a confirmed child profile and MUST validate that the observation date is
not before its birth date and not after the current local calendar date. The birth date MUST NOT be copied
into the journal payload.

#### Scenario: No confirmed profile exists

- **WHEN** a member attempts to create a native journal entry with only a profile draft or no profile
- **THEN** the operation is rejected without creating a row

#### Scenario: Date precedes birth

- **WHEN** an entry date is earlier than the current confirmed birth date
- **THEN** validation fails and the prior journal and profile state remain unchanged

### Requirement: Journal queries MUST be bounded and stable

The collection MUST support lifecycle and inclusive date filters, a bounded page size, and an opaque
cursor ordered by observation date, creation time, and UUID. Active entries MUST be the default. Page
boundaries MUST NOT duplicate or omit entries when several records share a date.

#### Scenario: The family loads more entries

- **WHEN** the first bounded page has a next cursor
- **THEN** the next request returns the immediately following records in the same stable order

#### Scenario: Archived records are requested

- **WHEN** the status filter is archived or all
- **THEN** the system returns only the requested lifecycle set without changing any row

### Requirement: Legacy profile observations MUST remain read-only compatibility data

Migration MUST NOT decrypt, rewrite, or silently insert legacy profile observations into the native
journal relation. The Web MAY display a bounded set of the current confirmed observation and formerly
confirmed observations carrying explicit confirmation provenance in a separately labelled read-only
section, collapsing adjacent equal values while preserving non-adjacent repetitions. Unconfirmed drafts
and ambiguous `legacy_superseded` revisions MUST NOT be promoted to journal facts.

#### Scenario: Existing family opens the new journal

- **WHEN** profile history contains dated observations with current or explicit historical confirmation
  provenance and the native relation is empty
- **THEN** the page shows those observations as legacy read-only records and offers native create rather
  than pretending that they were migrated

#### Scenario: Pre-lifecycle history has no reliable confirmation provenance

- **WHEN** an old superseded revision is marked only as `legacy_superseded`
- **THEN** the page omits it from the compatibility facts instead of presenting a possible old draft as a
  confirmed observation

#### Scenario: Identity-only history repeats an observation

- **WHEN** adjacent profile revisions contain the same observation because stable identity changed
- **THEN** the compatibility presentation shows one observation without deleting or changing history

### Requirement: The Web MUST provide explicit maintenance views

`#/child/journal` MUST default to the saved native list and provide separate detail, create, and edit
states. Filters, pagination, archive, restore, and deletion MUST operate on server-authoritative data.
Validation, conflict, and service failures MUST retain editor input. Journal state MUST be isolated from
profile state and cleared on logout, session loss, or account switch.

#### Scenario: Create fails validation

- **WHEN** a submitted observation is invalid
- **THEN** the editor remains open with the member's input and the saved collection is unchanged

#### Scenario: The account changes during a load

- **WHEN** a late response belongs to the previous authenticated member
- **THEN** it cannot populate the new member's list, detail, cursor, or editor

### Requirement: Native journal data MUST remain outside model context in this slice

Until exact per-turn journal provenance is implemented, native entries MUST NOT be disclosed to or used
by a generation provider. Existing assistant behavior MAY continue to use the confirmed profile's legacy
observation. Product copy and traceability MUST state this boundary.

#### Scenario: A native entry is saved

- **WHEN** a member subsequently asks the assistant about interests or routine
- **THEN** this slice does not silently send the native entry to the provider or claim it supported the
  answer

### Requirement: Retention and isolation controls MUST cover the new relation

The relation MUST use protected payloads, principal-scoped FORCE RLS, exact grants, stop-use enforcement,
household purge coverage, offline inventory coverage, and fail-closed downgrade. Active-row deletion MUST
NOT be presented as proof of erasure from WAL, snapshots, backups, exports, or historical turns.

#### Scenario: Household stop-use is active

- **WHEN** a journal read or mutation is attempted after deletion stop-use
- **THEN** RLS and repository authority reject the operation without exposing another household

#### Scenario: Downgrade would discard retained journal data

- **WHEN** migration `0016` contains any native journal row
- **THEN** the down migration refuses rather than dropping the relation

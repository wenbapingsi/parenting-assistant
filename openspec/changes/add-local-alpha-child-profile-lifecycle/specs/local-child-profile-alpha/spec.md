## ADDED Requirements

### Requirement: Profile lifecycle SHALL be explicit and version-safe

The Alpha SHALL let either authenticated active spouse discard the current draft and SHALL let only the
authenticated wife/family steward deactivate the current confirmed profile. Draft discard SHALL compare
the caller's exact state-wide version high-water mark; deactivation SHALL compare the exact active
confirmed revision even when a newer draft exists. Each command SHALL serialize with profile edits,
support an exact lost-response retry, and reject a stale or differently retired target. Deactivation
SHALL remove its structured confirmed-profile projection from model-context reads begun after the
mutation succeeds without rewriting prior or already-running turns. Retained member-private
conversation text SHALL remain a separately labelled context source rather than being presented as
profile state.

#### Scenario: Spouse discards the current draft

- **WHEN** either spouse discards the current draft using the current state version
- **THEN** the draft becomes a retired historical revision, the prior confirmed version remains active,
  and no provider is called

#### Scenario: Wife deactivates the confirmed profile

- **WHEN** the wife deactivates the exact current confirmed profile version
- **THEN** later turns receive no child-profile facts while the encrypted revision remains in bounded
  private history

#### Scenario: Husband attempts deactivation

- **WHEN** the husband attempts to deactivate the confirmed profile
- **THEN** the system returns forbidden and leaves profile state unchanged

#### Scenario: Lifecycle action uses stale state

- **WHEN** an edit or another lifecycle action has advanced or differently retired the observed state
- **THEN** the command returns a version conflict without selecting or overwriting a winner

### Requirement: Profile history SHALL retain truthful confirmation evidence

The Alpha SHALL expose the newest ten authorized profile revisions in newest-first order. A historical
entry SHALL expose its exact version, profile, state, update time, original confirmation time when one
exists, and fixed retirement reason/time. This presentation bound SHALL NOT be represented as physical
deletion; older encrypted revisions remain subject to household purge. Replacing a confirmed revision
SHALL NOT erase its original confirmation evidence. Version allocation SHALL use the maximum of all
revisions and SHALL NOT reuse a number after discard or deactivation.

#### Scenario: Confirmed profile is replaced

- **WHEN** the wife confirms a newer draft
- **THEN** the prior confirmed revision becomes `superseded` with reason `replaced_confirmed` and keeps
  its original confirmation time

#### Scenario: User saves after all active profiles are retired

- **WHEN** a spouse saves a new draft after discard or deactivation
- **THEN** its version is one greater than the retained high-water mark

#### Scenario: Existing superseded revision is upgraded

- **WHEN** the lifecycle migration encounters a superseded revision whose original transition is
  unknowable
- **THEN** it labels the row `legacy_superseded` without fabricating confirmation or actor metadata

### Requirement: Lifecycle controls SHALL be usable from the loopback Web UI

The authenticated Web UI SHALL show current draft/confirmed state, the newest ten history entries,
server-derived discard/deactivate capabilities, and truthful retention copy. Destructive-looking
controls SHALL require deliberate confirmation and refresh authoritative state after success, conflict,
or failure.

#### Scenario: Family reviews history

- **WHEN** an authenticated spouse opens or refreshes the profile section
- **THEN** the page shows bounded revision status and lifecycle metadata without reading browser storage

#### Scenario: User prepares a profile test

- **WHEN** a user selects **Prepare profile test** on an active confirmed profile
- **THEN** the page prepares a new blank conversation, pre-fills a fixed non-medical question, and does
  not call a provider until the user explicitly sends it; that send uses the then-current confirmed
  profile and reports the version actually supplied

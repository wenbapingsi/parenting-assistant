## ADDED Requirements

### Requirement: Every turn SHALL report child-profile version provenance

Every persisted workspace turn SHALL expose `childProfileVersionUsed` as a positive revision number or
`null`. The positive value SHALL be the confirmed profile version whose minimal projection was included
in that turn's generation-adapter input. `null` SHALL mean no version evidence: local-only turns did not
disclose the projection, while pre-migration provider and legacy rows may be unknown. It does not assert
that an external upstream accepted the request. A replay SHALL return the original committed value, and
later profile edits or deactivation SHALL NOT rewrite older turns.

#### Scenario: Provider uses a confirmed profile

- **WHEN** a provider-backed turn receives the confirmed minimal child facts
- **THEN** the turn persists and displays that confirmed revision version

#### Scenario: Provider adapter attempt fails after receiving context

- **WHEN** the provider adapter attempt received a confirmed profile but resolves through the fixed
  provider fallback
- **THEN** the fallback turn still reports the supplied profile version

#### Scenario: Local policy resolves the request

- **WHEN** safety or local policy returns without calling the provider
- **THEN** the stored turn reports `childProfileVersionUsed = null`

#### Scenario: Profile changes after an older turn

- **WHEN** the family confirms or deactivates a profile after a turn was stored
- **THEN** reloading that conversation continues to display the older turn's original profile version

### Requirement: Provider-backed profile verification SHALL use exact context evidence

Automated profile verification SHALL exercise the same conversation orchestration path used by the
Web UI and inspect the provider input rather than infer disclosure from generated wording. It SHALL
prove that only confirmed nickname, derived age months, interests, and routine notes are present, and
that draft values, birth date, revision metadata, and another member's data are absent.

#### Scenario: Confirmed version is tested in a clean conversation

- **WHEN** the user explicitly sends the prepared profile-test question in a new provider-bound
  conversation
- **THEN** the selected provider adapter receives the current confirmed minimal projection and the
  stored turn identifies the exact version supplied

#### Scenario: Deactivated profile is tested

- **WHEN** the same new-conversation journey runs after the confirmed profile was deactivated
- **THEN** the provider adapter input has an empty structured confirmed-profile projection and the turn
  reports no profile version; retained old conversation text is outside this assertion

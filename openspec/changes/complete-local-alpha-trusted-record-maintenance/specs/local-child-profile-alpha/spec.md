## MODIFIED Requirements

### Requirement: Alpha SHALL expose one bounded manual child profile

The local Alpha SHALL maintain at most one active child identity for its fixed household. Every new
identity revision SHALL contain exactly `nickname` and `birthDate`; after trimming, nickname SHALL be a
non-empty value of at most 64 UTF-8 bytes and birth date SHALL be a valid non-future `YYYY-MM-DD` local
calendar date. New identity writes SHALL reject observation, interest, routine, attachment, unknown, or
non-string structured fields.

The identity draft contract SHALL accept the current global profile-history high-water mark as
`expectedVersion`, including `0` for a new household and a non-zero value after all active revisions were
retired. It SHALL create the next encrypted identity-only draft without requiring a growth-journal entry.
The normal exact-version, wife-confirmation, discard, deactivation, history, one-child, encryption, and
household-authority rules SHALL remain in force.

The reader SHALL continue to accept legacy protected profile envelopes containing interests, routine
notes, and an optional persisted observation date. It SHALL expose those fields only as legacy observation
data and SHALL NOT rewrite the old ciphertext, manufacture missing values, or insert a native growth-
journal entry. A retained complete-profile bootstrap endpoint MAY remain for old clients only while both
active draft and confirmed snapshots are absent; the current Web SHALL use the identity contract instead.

#### Scenario: Family creates the first identity-only draft

- **WHEN** an active spouse saves a valid nickname and birth date against high-water version `0`
- **THEN** the system persists the first encrypted draft containing only those two identity fields
- **AND** it does not require or create an observation, growth-journal entry, or provider call

#### Scenario: Family rebuilds identity after all active revisions are retired

- **WHEN** no active draft or confirmed snapshot exists and an active spouse supplies the exact non-zero
  history high-water mark to the identity contract
- **THEN** the system creates the next identity-only draft without reusing a version or rewriting history

#### Scenario: Empty-state identity save uses a stale high-water mark

- **WHEN** a concurrent or prior lifecycle action has advanced the profile high-water mark
- **THEN** the identity save conflicts and creates no revision

#### Scenario: Identity request carries stage fields

- **WHEN** a caller adds `observedAt`, `interests`, `routineNotes`, an attachment, or any unknown field to
  the identity request
- **THEN** strict validation rejects the request before persistence or provider disclosure

#### Scenario: Legacy complete profile is read after upgrade

- **WHEN** an authorized caller reads a valid v1 or v2 profile revision
- **THEN** the system returns its stable identity and separately identifiable legacy observation fields
- **AND** it leaves the ciphertext and native growth-journal collection unchanged

### Requirement: Only confirmed minimal facts SHALL enter model context

For a new provider-backed turn, the latest active confirmed profile SHALL contribute only nickname and
completed current month age as stable identity facts. Birth date, version, confirmation metadata, member
identifiers, ciphertext, draft values, and retired identity values SHALL NOT be disclosed.

When that confirmed revision is a legacy envelope carrying a dated observation, existing context-selection
rules MAY additionally project its observation date, observation age, interests, and routine notes for
ordinary compatible questions. When native growth-journal context is selected, the legacy observation
SHALL be omitted under the native-journal precedence rule. An identity-only revision SHALL NOT be padded
with empty or inferred observation facts.

#### Scenario: New identity-only profile supports a later turn

- **WHEN** the wife has confirmed an identity-only draft and an authorized member starts a new turn
- **THEN** the provider may receive nickname and derived current age months
- **AND** it receives no birth date, interests, routine, observation date, or manufactured stage fact from
  that identity revision

#### Scenario: Identity exists only as a draft

- **WHEN** an authorized member starts a new turn before the wife confirms the identity draft
- **THEN** the provider receives no child-profile identity fact

#### Scenario: Native journal context accompanies a legacy confirmed profile

- **WHEN** a journal-intent turn selects one or more native growth-journal entries and the confirmed
  profile also contains a legacy observation
- **THEN** the provider receives the stable identity plus the bounded native journal context
- **AND** it does not receive the legacy observation as a competing peer fact

### Requirement: Web UI SHALL make draft and confirmation state visible

The loopback Web UI SHALL expose stable identity in the “基础资料” workspace and native dated observations
in the separate “成长日志” workspace. The basic editor SHALL contain only nickname and birth date and
SHALL submit the same identity-only contract for both first creation and later identity correction. It
SHALL NOT stage a new identity until a first observation is supplied, redirect the user into a journal
editor, or include journal fields in the request.

After a successful first save, the Web SHALL display the identity-only draft as awaiting wife confirmation.
The wife SHALL be able to confirm it without creating a journal. Native growth-journal creation SHALL
remain unavailable until a confirmed identity exists, then SHALL continue through its independent API and
lifecycle. Draft review and bounded history SHALL render identity-only revisions without inventing legacy
observation values, while genuine legacy revisions MAY remain in the separately labelled compatibility
presentation.

Direct navigation or refresh SHALL default to saved identity query rather than the editor. View changes
SHALL NOT write, confirm, deactivate, call a provider, or create a journal. Save failures SHALL retain the
identity input; successful saves and lifecycle actions SHALL refresh authoritative state. Dirty inputs and
version conflicts SHALL retain the existing unload, explicit reload, logout, session-expiry, and account-
switch protections.

#### Scenario: Empty household opens basic profile

- **WHEN** an active spouse opens or refreshes `#/child/basic` with no active profile
- **THEN** the page shows a saved-data empty state and an explicit create action rather than an observation
  form

#### Scenario: Spouse saves basic identity for the first time

- **WHEN** the spouse submits a valid nickname and birth date from the basic editor
- **THEN** the page saves an identity-only draft and returns to the draft review state
- **AND** it does not ask for interests, routine, or an observation date

#### Scenario: Wife confirms before any journal exists

- **WHEN** the wife reviews and confirms the exact identity-only draft version
- **THEN** the page shows confirmed basic identity and enables independent growth-journal creation
- **AND** the journal collection may still truthfully be empty

#### Scenario: Basic identity save fails

- **WHEN** saving fails validation, optimistic versioning, authority, or availability checks
- **THEN** the editor remains open with nickname and birth date available for correction
- **AND** the saved identity query and journal collection remain unchanged

#### Scenario: Legacy revision appears in bounded history

- **WHEN** profile history contains an older confirmed v1 or v2 revision with observation fields
- **THEN** the page labels those values as legacy compatibility data rather than part of the current
  identity-only editor
- **AND** it does not claim that a native journal was migrated

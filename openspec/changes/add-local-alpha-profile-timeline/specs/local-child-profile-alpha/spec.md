## MODIFIED Requirements

### Requirement: Alpha SHALL expose one bounded manual child profile

The local Alpha SHALL maintain at most one child profile for its fixed household. New profile drafts
SHALL contain exactly `nickname`, `birthDate`, `observedAt`, `interests`, and `routineNotes`.
`observedAt` SHALL be a valid `YYYY-MM-DD` calendar date no earlier than birth date and no later than
today, and SHALL identify when interests and routine notes were observed. Existing field limits,
unknown-field rejection, optimistic versioning, encryption, and one-child boundary remain unchanged.

The system SHALL read legacy protected four-field profile envelopes by deriving their observation date
from persisted confirmation time when present or update time otherwise. It SHALL NOT rewrite legacy
ciphertext merely to add the date.

Initial creation MAY accept all five fields in one request. Once a profile exists, stable identity
correction and dated observation maintenance SHALL use separate strict mutation contracts. The
identity contract SHALL accept only `nickname` and `birthDate`; the observation contract SHALL accept
only `observedAt`, `interests`, and `routineNotes`. The server SHALL merge the accepted field group
with the current snapshot and SHALL reject unknown or cross-group fields before persistence.

#### Scenario: Parent saves a stage without changing identity

- **WHEN** a parent submits a dated observation through the observation contract
- **THEN** the system creates the draft with the current nickname and birth date unchanged

#### Scenario: Stage request attempts to change stable identity

- **WHEN** an observation request also contains nickname or birth date
- **THEN** strict schema validation rejects the request before persistence

#### Scenario: Parent explicitly corrects stable identity

- **WHEN** a parent enters the separate identity editor and submits nickname or birth date
- **THEN** the system creates a draft with the current dated observation unchanged and requires the
  normal confirmation lifecycle

#### Scenario: Parent saves a later stage

- **WHEN** an active spouse saves interests and routine notes with a valid later observation date
- **THEN** the system creates a new encrypted draft revision without changing the prior confirmed
  observation until the new revision is confirmed

#### Scenario: Observation date is outside the child's lifetime

- **WHEN** a caller submits an observation before birth date or after today
- **THEN** the system rejects the draft before persistence or provider disclosure

#### Scenario: Legacy profile is read after upgrade

- **WHEN** an authorized caller reads a canonical v1 protected profile revision
- **THEN** the system returns it with a derived persisted-date observation and leaves its ciphertext
  unchanged

### Requirement: Only confirmed minimal facts SHALL enter model context

For a new provider-backed turn, only the latest active confirmed child-profile snapshot SHALL enter
context. In addition to nickname, current completed month age, interests, and routine notes, the
projection SHALL contain observation date and completed month age at observation. It SHALL NOT contain
birth date, older observations, drafts, lifecycle metadata, member identifiers, or ciphertext.

Provider instructions SHALL treat interests and routine notes as facts from the marked observation
stage. When observation age is materially earlier than current age, the answer SHALL NOT state them as
current facts and SHOULD request a recent update when current preference or routine matters.

#### Scenario: Confirmed observation is older than the child today

- **WHEN** a new turn uses a confirmed profile whose observation month age is earlier than current age
- **THEN** provider context identifies both ages and instructions prevent silently presenting the old
  interests or routine as current

### Requirement: Web UI SHALL make draft and confirmation state visible

The loopback Web UI SHALL let an authorized spouse set a stage observation date, preserve nickname and
birth date while starting a blank stage, and display the bounded recent revision window by observation
date with derived completed month age. It SHALL preserve draft/confirmed/retired labels and SHALL NOT
present an unconfirmed draft as a confirmed timeline fact.

After initial creation, nickname and birth date SHALL be read-only in the stage editor. The Web UI
SHALL provide an explicit, separately saved identity-correction mode and SHALL NOT enable observation
controls while that mode is active.

#### Scenario: Family adds a new age-stage observation

- **WHEN** a spouse selects the new-stage action after loading an existing profile
- **THEN** the page keeps nickname and birth date, defaults observation date to today, clears interests
  and routine notes, and requires the normal save-and-confirm lifecycle

#### Scenario: Existing profile is opened for stage maintenance

- **WHEN** a spouse loads an existing profile without selecting identity correction
- **THEN** nickname and birth date remain visible but cannot be edited, while the dated observation
  fields can be maintained independently

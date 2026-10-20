## MODIFIED Requirements

### Requirement: Alpha SHALL expose one bounded manual child profile

The local Alpha SHALL maintain at most one child profile for its fixed household. New profile drafts
SHALL contain exactly `nickname`, `birthDate`, `observedAt`, `interests`, and `routineNotes`.
`observedAt` SHALL be a valid `YYYY-MM-DD` calendar date no earlier than birth date and no later than
today, and SHALL identify when interests and routine notes were observed. For this attended loopback
Alpha, today SHALL mean the local calendar day of the Node process running the API so it agrees with
the same-machine Web date controls. Existing field limits, unknown-field rejection, optimistic
versioning, encryption, and one-child boundary remain unchanged.

The system SHALL read legacy protected four-field profile envelopes by deriving their observation date
from persisted confirmation time when present or update time otherwise. It SHALL NOT rewrite legacy
ciphertext merely to add the date.

The complete-profile draft contract MAY accept all five fields only while both active draft and active
confirmed snapshots are absent. This empty-active-state bootstrap also applies after a draft was
discarded or a confirmed profile was deactivated: `expectedVersion` SHALL equal the current global
history high-water mark, which MAY be greater than zero, and a successful save SHALL allocate exactly
the next version. A stale high-water mark SHALL conflict. If either active snapshot exists, the server
SHALL reject a complete-profile draft rather than allowing it to bypass field-group isolation.

Once an active profile exists, stable identity correction and dated observation maintenance SHALL use
separate strict mutation contracts. The identity contract SHALL accept only `nickname` and `birthDate`;
the observation contract SHALL accept only `observedAt`, `interests`, and `routineNotes`. The server
SHALL merge the accepted field group with the current snapshot and SHALL reject unknown or cross-group
fields before persistence.

#### Scenario: Family recreates a profile after all active snapshots are retired

- **WHEN** neither an active draft nor an active confirmed snapshot exists and a complete-profile draft
  supplies the current non-zero history high-water mark
- **THEN** the system creates the next encrypted draft version without rewriting retired history

#### Scenario: Complete-profile write attempts to bypass a narrow editor

- **WHEN** an active draft or confirmed snapshot exists and a caller submits the complete-profile draft
  contract
- **THEN** the system rejects the request and requires the identity or observation mutation contract

#### Scenario: Empty-state recreation uses a stale high-water mark

- **WHEN** active snapshots are absent but the complete-profile draft supplies an older expected version
- **THEN** the system reports a version conflict and creates no revision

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

#### Scenario: Local day has advanced before UTC

- **WHEN** the same-machine Web submits a birth or observation date equal to the API process local
  calendar day while UTC is still on the previous day
- **THEN** the system accepts that date as today rather than rejecting it as a future date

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

The loopback Web UI SHALL expose stable identity as “基础资料” and dated interest/routine observations as
an independent “成长日志” module. Each module SHALL default to querying its saved content and SHALL
require an explicit add/edit action before displaying editable controls. Direct navigation or refresh
SHALL NOT default to either editor.

The basic-profile editor SHALL expose only nickname and birth date as editable values. The growth-journal
editor SHALL expose only observation date, interests, and routine notes; nickname and birth date SHALL
NOT be editable from that module. The journal query SHALL form its compatibility timeline from the most
recent ten profile revisions, order representatives by observation date with derived completed month age,
preserve draft/confirmed/retired labels, and SHALL NOT present an unconfirmed draft as a confirmed fact.

Switching modules or query/edit views SHALL NOT create, save, confirm, or deactivate a revision and SHALL
NOT invoke a generation provider. A failed save SHALL retain the current module's edit input for
correction without replacing the saved-data query result. The page SHALL show the complete pending draft
for review before confirmation, including both stable identity and dated observation values, even though
the two editors remain separate. When a pending draft changes only one field group, the other editor
SHALL be blocked from creating a competing draft until the family confirms or discards the current one.

For a household with no active profile, saving the basic-profile form SHALL stage nickname and birth date
only in page memory and SHALL direct the user to create the first growth-journal entry. No profile write
occurs until that entry is submitted as one complete initial draft at the current high-water version.
Reload, refresh, logout, session invalidation, or account switch MAY clear this page-only bootstrap state;
an explicit reload SHALL warn before replacing staged or otherwise unsaved profile input.

The Web SHALL avoid a write when an edited identity or observation is equal to its current baseline. For
the growth-journal presentation only, it SHALL collapse consecutive revisions with the same observation
date, interests, and routine notes, choosing one representative while leaving persisted revisions intact.
An identical observation that recurs after a different observation SHALL remain a separate timeline item.

Every displayed historical journal age SHALL be recalculated against one authoritative current birth date
rather than each revision's embedded birth date. The Web SHALL prefer the active confirmed profile birth
date, then the active draft birth date when no confirmed profile exists, then the newest available history
entry as an empty-active-state fallback. A pending birth-date correction SHALL therefore not change the
confirmed timeline age until it is confirmed. This display derivation SHALL NOT rewrite encrypted history.

Automatic route restoration or module entry SHALL NOT reload child-profile state while the page is in a
version-conflict state or has unsaved/staged input. Explicit reload MAY replace that state only after user
confirmation. Browser refresh/close navigation and an explicit logout SHALL request confirmation when
unsaved editor input or a page-only initial identity exists. Natural session expiry SHALL still clear the
session and all transient profile state without waiting for confirmation.

#### Scenario: Family adds a new age-stage observation

- **WHEN** a spouse selects the new-stage action after loading an existing profile
- **THEN** the page keeps nickname and birth date, defaults observation date to today, clears interests
  and routine notes, and requires the normal save-and-confirm lifecycle

#### Scenario: Existing profile is opened for journal maintenance

- **WHEN** a spouse enters the growth-journal add/edit view for an existing profile
- **THEN** only the dated observation fields can be maintained
- **AND** nickname and birth date are not offered as editable journal fields

#### Scenario: Family opens the child profile

- **WHEN** an authorized spouse directly opens or refreshes the basic-profile module
- **THEN** the Web shows the saved stable identity or an empty state instead of an editable mixed form
- **AND** adding or editing identity requires an explicit action

#### Scenario: Family opens the growth journal

- **WHEN** an authorized spouse directly opens or refreshes the growth-journal module
- **THEN** the Web shows saved dated observations ordered as a growth journal
- **AND** adding or editing an observation requires an explicit action

#### Scenario: Growth-journal save fails

- **WHEN** saving an observation fails validation, optimistic versioning, or availability checks
- **THEN** the journal input remains available for correction and the saved journal remains unchanged

#### Scenario: Wife reviews a pending draft from either module

- **WHEN** a draft is awaiting confirmation after an identity or growth-journal change
- **THEN** the page displays the complete draft values and lifecycle actions without presenting them as
  confirmed facts

#### Scenario: Family starts its first profile from the basic module

- **WHEN** no active profile exists and a spouse completes the basic-profile editor
- **THEN** the page holds the identity only in memory and opens the first growth-journal editor
- **AND** the complete initial draft is persisted only after the first dated observation is submitted

#### Scenario: Explicit reload would replace unsaved profile input

- **WHEN** the page contains changed identity input, changed journal input, or a staged initial identity
  and the user requests reload
- **THEN** the page asks for confirmation before issuing the authoritative profile read

#### Scenario: Identity-only revisions repeat the same journal content

- **WHEN** adjacent profile revisions have the same observation date, interests, and routine notes
- **THEN** the journal query shows one representative timeline item without deleting revision history
- **AND** the same content after an intervening different observation remains separately visible

#### Scenario: Confirmed birth date was corrected after an older journal entry

- **WHEN** the current confirmed profile birth date differs from the birth date embedded in an older
  history revision
- **THEN** the Web recalculates that entry's displayed age using the current confirmed birth date
- **AND** it does not mutate the stored historical revision

#### Scenario: Route restoration encounters a dirty or conflicted profile

- **WHEN** automatic route loading reaches the child-profile module while unsaved input or a version
  conflict is present
- **THEN** the Web preserves the current local state and does not start an authoritative reload

#### Scenario: User leaves with an in-memory profile change

- **WHEN** the user refreshes or closes the browser, or explicitly logs out, while profile input is dirty
  or an initial identity exists only in page memory
- **THEN** the Web requests confirmation before the user-initiated action discards that input

#### Scenario: Session expires naturally with unsaved profile input

- **WHEN** the authenticated session reaches expiry without a user-initiated logout
- **THEN** the Web clears credentials and transient profile state without blocking on a confirmation dialog

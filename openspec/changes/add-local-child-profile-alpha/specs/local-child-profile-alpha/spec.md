## ADDED Requirements

### Requirement: Alpha SHALL expose one bounded manual child profile

The local Alpha SHALL maintain at most one child profile for its fixed household. The accepted profile
SHALL contain exactly `nickname`, `birthDate`, `interests`, and `routineNotes`; after trimming,
nickname SHALL be a non-empty value of at most 64 UTF-8 bytes, interests SHALL contain at most 12 unique
non-empty values of at most 80 UTF-8 bytes each, routine notes SHALL be at most 2000 UTF-8 bytes, and
birth date SHALL be a valid non-future `YYYY-MM-DD` calendar date. For this attended loopback Alpha,
the future-date boundary SHALL use the local calendar day of the Node process running the API so it
agrees with the same-machine Web date control. The API SHALL reject unknown fields, malformed values,
a stale expected version, and request shapes that add file/attachment fields or non-string structured
payloads.

#### Scenario: Spouse saves a valid draft

- **WHEN** either authenticated spouse with active household authority saves a valid exact profile
  against the current version
- **THEN** the system persists a new encrypted draft version and returns the non-secret draft and
  confirmed state without making a provider call

#### Scenario: Caller submits unsupported input

- **WHEN** a caller submits a future or malformed birth date, an over-limit field, an unknown or
  attachment field, a stale version, or a non-string structured payload
- **THEN** the system rejects the request before profile persistence or provider disclosure

#### Scenario: Browser and API have entered a new local day before UTC

- **WHEN** the same-machine Web submits a birth date equal to the API process local calendar day while
  UTC is still on the previous day
- **THEN** the system accepts the birth date as today rather than rejecting it as a future date

#### Scenario: Caller attempts a second child

- **WHEN** a member saves another profile in this Alpha household
- **THEN** the system treats it as a new version of the one supported child profile and SHALL NOT create
  or merge a second child identity

### Requirement: Confirmation SHALL be an explicit family-steward action

Both fixed adult members SHALL be able to view and save a profile draft. Only the authenticated fixed
wife/family-steward principal with active authority SHALL confirm the exact current draft version. A
new draft SHALL NOT silently replace the last confirmed snapshot used by conversation context.

#### Scenario: Wife confirms the current draft

- **WHEN** the authenticated wife confirms the exact current draft version
- **THEN** that draft becomes the confirmed snapshot and the response reports the resulting version and
  confirmation time

#### Scenario: Husband attempts confirmation

- **WHEN** the authenticated husband/admin attempts to confirm a draft
- **THEN** the system returns forbidden and leaves both draft and confirmed state unchanged

#### Scenario: Confirmation races with an edit

- **WHEN** a confirmation supplies an expected version older than the current draft
- **THEN** the system reports a version conflict and SHALL NOT confirm either version implicitly

#### Scenario: Confirmed profile receives a later edit

- **WHEN** either spouse saves a new draft after a profile was confirmed
- **THEN** the prior confirmed snapshot remains the active conversation context until the wife confirms
  the newer draft

### Requirement: Only confirmed minimal facts SHALL enter model context

For a new, non-replayed turn, the conversation service SHALL first prove active member authority and
then read the household's confirmed profile. A missing or draft-only profile SHALL produce an empty
`confirmedChildFacts` projection. A valid confirmed profile SHALL project only nickname, completed
UTC calendar age months, interests, and routine notes. It SHALL NOT expose birth date, version,
confirmation metadata, member identifiers, ciphertext, or draft values to the generation provider.

Completed UTC calendar age months SHALL equal the UTC year/month difference, reduced by one when the
current UTC day-of-month is earlier than the birth day-of-month. Invalid or future persisted dates
SHALL fail closed without provider disclosure.

#### Scenario: Later turn uses a confirmed profile

- **WHEN** an authorized member starts a new provider-backed turn after profile confirmation
- **THEN** the selected provider receives nickname, derived age months, interests, and routine notes as
  family-sensitive confirmed child facts, without receiving the birth date

#### Scenario: Profile is only a draft

- **WHEN** an authorized member starts a new turn while no profile has been confirmed
- **THEN** the selected provider receives no child-profile facts and no draft value

#### Scenario: Authority is inactive

- **WHEN** household deletion or authority revocation makes the member inactive
- **THEN** the conversation service SHALL NOT read the profile or call a generation provider

#### Scenario: Dynamic provider mode uses a profile

- **WHEN** a confirmed profile exists and a dynamically selected provider handles a later new turn
- **THEN** the provider receives the confirmed minimal profile projection but no persisted prior-turn
  text

### Requirement: Profile APIs SHALL reuse the authenticated same-origin boundary

The Alpha SHALL expose `GET /pilot/v1/child-profile`, `PUT /pilot/v1/child-profile/draft`, and
`POST /pilot/v1/child-profile/confirm`. All routes SHALL require the existing authenticated short
session, active database authority, same-origin transport boundary, and CSRF proof where the method
mutates state. Responses SHALL return only the caller-authorized profile projection and `canEdit` /
`canConfirm` capabilities derived by the server.

#### Scenario: Authenticated spouse opens the profile form

- **WHEN** either authenticated active spouse requests the child-profile state
- **THEN** the API returns `{version, canEdit, canConfirm, draft, confirmed}` with confirmation capability
  true only for the wife

#### Scenario: Unauthenticated or cross-origin caller requests profile data

- **WHEN** an unauthenticated caller or a request outside the exact same-origin boundary accesses a
  child-profile route
- **THEN** the server rejects the request without returning profile content

#### Scenario: Mutation omits CSRF proof

- **WHEN** an otherwise authenticated caller saves or confirms without a valid current CSRF proof
- **THEN** the server rejects the mutation and leaves profile state unchanged

### Requirement: Profile persistence SHALL follow household privacy and deletion boundaries

The profile payload SHALL be encrypted with context-bound PAF2 protection before PostgreSQL
persistence. Reads and mutations SHALL execute in the caller's household/member principal transaction
and SHALL NOT permit cross-household access. Minimal version, status, actor, and timestamp metadata MAY
remain plaintext. Household deletion SHALL immediately stop profile reads and writes and physical purge
SHALL remove encrypted profile payloads before recording successful purge completion.

#### Scenario: Runtime database is inspected without field keys

- **WHEN** a local operator examines profile table rows directly
- **THEN** nickname, birth date, interests, and routine notes are absent from plaintext columns

#### Scenario: Household deletion starts

- **WHEN** the household deletion request is accepted
- **THEN** subsequent profile reads, saves, confirmations, context construction, and provider calls are
  denied

#### Scenario: Household purge completes

- **WHEN** the maintenance purge reports success for the household
- **THEN** no active encrypted draft or confirmed child-profile payload remains in the runtime database

### Requirement: Web UI SHALL make draft and confirmation state visible

The loopback Web UI SHALL provide a manual form for the four supported fields, label the current draft
and confirmed versions, expose save according to `canEdit`, and expose confirmation according to
`canConfirm`. It SHALL explain that saving does not call a provider, only confirmed data affects later
answers, and birth date is converted locally to age months before provider disclosure.

#### Scenario: Husband creates the first profile draft

- **WHEN** the husband enters the four fields and saves
- **THEN** the page shows a pending draft and does not claim that the assistant is already using it

#### Scenario: Wife completes the handoff

- **WHEN** the wife logs in, reviews the current draft, and confirms it
- **THEN** the page shows the confirmed version and directs the family to test it with a new chat turn

#### Scenario: User looks for document upload

- **WHEN** a user opens this profile slice
- **THEN** the page does not offer PDF, image, camera, OCR, Word, or batch-upload controls and clearly
  identifies manual entry as the supported path

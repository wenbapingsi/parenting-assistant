## ADDED Requirements

### Requirement: Explicit read intents SHALL gate every native growth-journal query

The local Alpha SHALL read native growth journals only for an explicit read-only interest, routine, or
growth-journal history request. Mutation requests, development-normality or medical questions, ASQ and
health-report requests, toy/book progress, recommendations, and unrelated consultation SHALL perform
zero growth-journal reads.

#### Scenario: Parent asks about recent interests

- **WHEN** an active member explicitly asks what the child has recently liked
- **THEN** the system reads a bounded current-principal interest projection from active native journals
- **AND** it does not read toy/book resources or send a catalog or knowledge request

#### Scenario: Parent asks whether development is normal

- **WHEN** the request asks for a health or development-normality judgment
- **THEN** the growth-journal repository is not queried
- **AND** interests or routines are not substituted for an assessment report

### Requirement: Journal selection SHALL be active-only, deterministic, bounded, and status explicit

The assistant read SHALL select only active journals, use observation date plus a stable tie-break, and
return no more than one source for a latest request or five sources for a recent/change request. Interest
and routine scopes SHALL omit journals that have no data in that scope. A repository failure SHALL be
`unavailable`, not an empty result.

#### Scenario: More than five recent journals match

- **WHEN** more than five active records match a recent or change request
- **THEN** exactly the stable newest bounded set is eligible
- **AND** omitted journals do not enter provider input or turn provenance

#### Scenario: No active journal matches

- **WHEN** an explicit journal request has no matching active record
- **THEN** the system returns local policy with `no_match`, an empty source list, and no provider or knowledge call
- **AND** it does not claim that the child has never had that interest or routine

#### Scenario: Repository read fails

- **WHEN** the native journal repository cannot complete an explicit read
- **THEN** the system returns local policy with `unavailable`
- **AND** it does not present the failure as proof that no record exists

### Requirement: Provider projection SHALL keep dated observations separate from stable identity

For a retrieved request, the provider projection SHALL contain only selected observation dates,
interests, and optional routine notes. It SHALL omit journal IDs, versions, lifecycle state, birth date,
and unselected records. When native journal context exists, confirmed child facts SHALL contain identity
facts only and SHALL NOT also include legacy-profile interests, routine notes, or observation dates.

#### Scenario: One dated routine is projected

- **WHEN** one matching routine journal enters generation
- **THEN** the provider is instructed to describe it as an observation from that date
- **AND** it does not state that the routine is current, diagnostic, or age-expected

#### Scenario: A change question has only one date

- **WHEN** only one distinct observation date is available
- **THEN** the answer states the evidence limit
- **AND** it does not infer a trend or change direction

### Requirement: Turn provenance SHALL retain the exact bounded journal source

Every explicit journal turn SHALL persist its retrieval status, generation-boundary use, and at most
five exact journal IDs, versions, observation dates, interest counts, and routine-presence flags inside
the encrypted member-private request envelope. Older turns SHALL decode this field as null and SHALL
NOT be enriched from current journals.

#### Scenario: Exact request is replayed

- **WHEN** the same request is replayed with the same idempotency key
- **THEN** the stored answer and identical growth-journal provenance return with `replayed=true`
- **AND** neither the journal repository nor the generation provider is called again

#### Scenario: Journal is edited after an answer

- **WHEN** an older conversation is reopened after a source version changes
- **THEN** its saved date, answer-time version, and summary remain unchanged
- **AND** the old turn is not silently rebound to the current version

### Requirement: Journal-backed history SHALL not bypass current retrieval rules

A turn with non-null growth-journal provenance SHALL remain visible to its member but SHALL NOT enter
ordinary recent provider history. A topic-free follow-up MAY continue only after exact active ID/version
re-read of every prior source; version drift, archive, deletion, or access loss SHALL fail closed and
SHALL NOT substitute a current or similar record.

#### Scenario: Referenced journal was archived

- **WHEN** a member asks a topic-free elaboration after one referenced journal was archived
- **THEN** the system returns a local source-changed response
- **AND** it does not call the provider with the old turn or a replacement journal

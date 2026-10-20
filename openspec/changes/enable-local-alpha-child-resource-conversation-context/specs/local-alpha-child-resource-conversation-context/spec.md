## ADDED Requirements

### Requirement: Explicit resource intents SHALL gate every family-library read

The local Alpha SHALL classify only explicit toy progress, book reading, book comprehension, or mixed
toy-and-book progress requests as child-resource requests. It SHALL query the authenticated household's
active resource identities and dated play/reading events only after one of those intents is established.
D2.1 SHALL NOT read ability links, challenges, or reading/comprehension goals. Unrelated consultation,
health, catalog advice, and ordinary activity suggestions SHALL NOT read resource records merely because
those records could be relevant.

#### Scenario: User asks about a saved book's comprehension

- **WHEN** an active member explicitly asks what the child has understood from a named saved book
- **THEN** the system reads the bounded book comprehension projection for the current principal
- **AND** it does not query the toy repository or an external catalog provider

#### Scenario: User asks for a new book recommendation

- **WHEN** an active member asks for books suitable for an age without asking about saved reading history
- **THEN** the generation path does not read the family toy or book repository
- **AND** no child-resource provenance is attached to the turn

### Requirement: Resource context SHALL be deterministic, bounded, and status explicit

One turn SHALL select at most five unique resources and at most five events across all selected
resources. Selection SHALL be deterministic and prioritize recorded occurrence dates over storage
time. A retrieved result SHALL contain at least one source. A no-match or unavailable result SHALL
contain no source and SHALL remain distinguishable so a repository failure cannot be presented as
proof that the family has no records.

#### Scenario: More than five events match

- **WHEN** an explicit resource question matches more than five resources or five dated events
- **THEN** the selector returns at most five unique resources and five events in stable order
- **AND** omitted records do not appear in provider context or turn provenance

#### Scenario: Archived resource matches the wording

- **WHEN** an explicit request names a resource that is currently archived
- **THEN** the D2.1 selector does not return that resource or its events
- **AND** it does not read related ability links, challenges, or goals

#### Scenario: Resource repository is unavailable

- **WHEN** an explicit resource request cannot read its required repository
- **THEN** the turn returns a fixed local-policy answer and records `unavailable` with an empty source list and `disclosure=not_disclosed`
- **AND** the answer does not claim that no matching family record exists
- **AND** knowledge retrieval and generation provider calls remain zero

### Requirement: Provider projection SHALL preserve family facts without upgrading them to assessment

The Agent SHALL receive child-resource context as a field separate from child profile, ASQ-3, health
exam, public knowledge, and recent conversation. Provider projection SHALL omit internal resource and
event IDs, catalog URLs, unselected records, ability links, challenges, and goals. Responses SHALL treat
resource identity, event stages, notes, and comprehension signals as untrusted dated family observations
and SHALL NOT derive diagnoses, ASQ scores, age-standard compliance, or automatic mastery from them.

#### Scenario: One reading observation is projected

- **WHEN** a confirmed reading event says that the child retold part of a story on a recorded date
- **THEN** the provider may summarize that dated observation
- **AND** it does not claim general comprehension mastery or age-expected development

#### Scenario: Public knowledge is also retrieved

- **WHEN** one turn has both approved public knowledge and matching family records
- **THEN** the Agent keeps the two source classes structurally separate
- **AND** the public source cannot overwrite or manufacture a family event

### Requirement: Turn provenance SHALL preserve the exact bounded source snapshot

Each explicit resource turn SHALL persist its intent, retrieval status, generation-boundary use, and
the exact selected resource kind, ID, version, bounded label snapshot, plus selected event ID, version,
and occurrence date. The snapshot SHALL use the same encrypted member-private protection as the turn.
Old turns without the field SHALL decode as null and SHALL NOT be enriched from current repository
state. Exact replay, refresh, and restart SHALL return the stored snapshot without re-reading resources.

#### Scenario: Resource is renamed after the answer

- **WHEN** a member reopens an older conversation after renaming a referenced book
- **THEN** the older turn still shows the bounded label and version saved with that turn
- **AND** the system does not rewrite provenance from the current book row

#### Scenario: Exact request is replayed

- **WHEN** the same resource request is retried with the same idempotency key
- **THEN** the same answer and child-resource provenance return with `replayed=true`
- **AND** neither the resource repositories nor the generation provider is called again

### Requirement: Deletion SHALL stop future and indirect provider use

Permanent resource deletion SHALL prevent that resource from entering every later child-resource
selection. Existing encrypted conversation text and source snapshots MAY remain until the member
deletes that conversation or household purge applies. A prior turn carrying child-resource provenance
SHALL NOT be reused as later provider history, so a deleted resource cannot re-enter generation through
quoted conversation context.

#### Scenario: Referenced resource is deleted

- **WHEN** a member permanently deletes a book referenced by an older answer and then continues that conversation
- **THEN** the deleted book is absent from the new resource selection
- **AND** the older resource-backed turn is not sent as recent provider context

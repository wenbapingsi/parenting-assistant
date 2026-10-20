## MODIFIED Requirements

### Requirement: Assistant retrieval SHALL require an explicit toy or book intent

The assistant SHALL read active family toy/book identities and dated play/reading events only for an
explicit toy-progress, book-reading, book-comprehension, or mixed-progress intent. D2.1 SHALL NOT read
ability links, challenges, or goals. Each turn SHALL project no
more than five matching resources and five events in total, SHALL save encrypted provenance for the
actual versions selected, and SHALL instruct the model to distinguish dated family observations from
inference. Ordinary consultation, health questions, and catalog advice SHALL NOT read these domains.

#### Scenario: User asks about one puzzle's progress

- **WHEN** the local intent explicitly matches a specific saved puzzle
- **THEN** the system reads only a bounded current-principal projection and records the selected versions
- **AND** the answer does not interpret completion records as diagnosis, ASQ score, or age-standard proof

#### Scenario: User asks an unrelated health question

- **WHEN** the request does not contain an explicit toy or book progress intent
- **THEN** neither resource repository is queried
- **AND** the turn's child-resource context is null

#### Scenario: Matching family records are absent

- **WHEN** an explicit toy or book progress intent returns no matching active record
- **THEN** the system returns local policy and records a no-match status with no source and `disclosure=not_disclosed`
- **AND** it does not state that the child has never had that experience
- **AND** it does not call knowledge retrieval or the generation provider

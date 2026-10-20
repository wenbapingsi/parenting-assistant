## ADDED Requirements

### Requirement: Workspace turns SHALL expose bounded growth-journal provenance

Every workspace turn response SHALL contain `growthJournalContext` as null or a strictly validated
object with retrieved/no-match/unavailable status, public provider-context/not-disclosed state, and no
more than five bounded source summaries. The public response SHALL NOT expose the internal generation
boolean as a separate field.

#### Scenario: Provider-backed journal answer is restored

- **WHEN** a member creates, exactly replays, refreshes, or restarts into a journal-backed answer
- **THEN** every response contains the same dates, answer-time versions, interest counts, and routine flags
- **AND** no current repository read is used to manufacture or update historical provenance

#### Scenario: Older turn predates E1.3

- **WHEN** a workspace loads a v1-v6 turn
- **THEN** the API returns `growthJournalContext=null`
- **AND** it does not infer the old turn's source from present journals or legacy profile observations

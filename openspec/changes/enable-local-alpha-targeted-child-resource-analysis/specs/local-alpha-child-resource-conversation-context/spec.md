## ADDED Requirements

### Requirement: Exact resource selection SHALL use a bounded wider analysis projection

When a member explicitly selects an active toy or book from its detail view, the system SHALL attach an
exact kind, resource ID, and version to that turn only. The server SHALL resolve the target under the
authenticated principal, SHALL require the exact active version, and SHALL NOT fall back to name search.
Only this exact-target path MAY additionally read bounded ability/challenge or reading-goal records.

#### Scenario: Member analyzes the open toy

- **WHEN** the member selects “让助手分析” on an active toy and sends “最近有什么变化”
- **THEN** the request carries the exact toy coordinate for that turn
- **AND** the provider-safe context contains one toy, at most five selected events, and bounded challenge/ability context
- **AND** a same-name toy is not substituted

#### Scenario: Selected version is stale

- **WHEN** the submitted resource version is no longer the current active version
- **THEN** the system rejects the target without performing fuzzy fallback or generation
- **AND** the client clears the stale selection and asks the member to reopen the resource

#### Scenario: Exact analysis cannot open a required reader or provider configuration

- **WHEN** the exact-resource reader fails or the selected/conversation-bound generation configuration cannot be bound before commit
- **THEN** the whole turn fails without generation or turn persistence
- **AND** the Web client keeps the frozen target and request identity for an exact retry

#### Scenario: Text-only D2.1 request has no explicit target

- **WHEN** a member asks an explicit resource-progress question without selecting a detail target
- **THEN** the existing D2.1 bounded identity/event selector remains in use
- **AND** ability links, challenges, and goals remain unread

### Requirement: Resource trend summaries SHALL be deterministic and evidence-limited

For an exact target, application code SHALL compute the first and latest selected event dates and stages,
the actually linked challenges/goals or comprehension signals, and goals in the bounded projection that
lack selected event evidence. The model SHALL receive this summary separately from source claims and SHALL
NOT infer mastery, diagnosis, age-standard achievement, or unobserved long-term trends.

#### Scenario: Reading events contain comprehension signals

- **WHEN** selected book events contain recall and retell signals on dated observations
- **THEN** the deterministic summary reports those signals and their bounded date range
- **AND** the generated explanation may describe them as family observations but not as proof of mastery

#### Scenario: A goal has no selected event evidence

- **WHEN** an active reading goal has no link from the selected event window
- **THEN** it is described as lacking observation evidence in the current window
- **AND** it is not described as failed or incomplete

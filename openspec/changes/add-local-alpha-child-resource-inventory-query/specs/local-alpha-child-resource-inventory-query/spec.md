## Purpose

Allow the supervised local Alpha assistant to answer explicit questions about toys and books already
saved by the family without requiring growth events or confusing ownership with observed use or mastery.

## ADDED Requirements

### Requirement: Explicit inventory intents SHALL gate saved-resource reads

The local Alpha SHALL classify explicit questions about saved toys, saved books, or both as
`toy_inventory`, `book_inventory`, or `mixed_inventory`, with selector `inventory`. It SHALL query the
authenticated principal's current household only after one of those intents is established. Ordinary
consultation, health questions, recommendations, catalog lookup, and mutation requests SHALL NOT use
this inventory path.

#### Scenario: Parent asks what toys and books the child has

- **WHEN** an active member asks “小蛮有哪些书和玩具”
- **THEN** the system selects the bounded active book and toy inventory for that member's household
- **AND** it does not treat the child name as a client-supplied household or child coordinate

#### Scenario: Parent asks what to buy next

- **WHEN** a member asks for a new toy or book recommendation
- **THEN** the inventory selector does not read saved family records
- **AND** no inventory provenance is attached to the turn

### Requirement: Inventory results SHALL include active records without events

One inventory turn SHALL select at most five active resource records in total. A saved active toy or
book SHALL remain eligible even when it has no play or reading event. Archived, deleted, unsaved catalog
candidates, and inaccessible records SHALL be excluded.

#### Scenario: Saved toy has no play event

- **WHEN** an active toy record matches a toy-inventory question but has no play events
- **THEN** the toy is returned as a saved inventory source with an empty event list
- **AND** the result is `retrieved`, not `no_match`

#### Scenario: Mixed inventory exceeds the budget

- **WHEN** the household has more than five active toys and books
- **THEN** the selector returns at most five records across both kinds in deterministic order
- **AND** the answer does not claim that the bounded selection is a complete export

#### Scenario: Only archived records exist

- **WHEN** every otherwise matching record is archived
- **THEN** the new inventory query returns `no_match` with no sources
- **AND** it does not silently include archived records

### Requirement: Inventory answers SHALL distinguish storage from observed behavior

Inventory context SHALL prove only that the family saved an active record. Deterministic inventory copy
SHALL NOT claim that the child played with, read, understood, completed, or mastered an item. Those
claims require a separate event-backed path.

#### Scenario: Saved book has never been recorded as read

- **WHEN** a book appears in a book-inventory result with no reading event
- **THEN** the answer may identify it as a saved or held book
- **AND** it does not describe the book as read, understood, or completed

### Requirement: Inventory queries SHALL remain read-only and local-policy only

Inventory selection SHALL NOT create, modify, archive, restore, or delete a toy, book, goal, challenge,
or event. It SHALL NOT call catalog providers, web search, resource-photo understanding, or
AnythingLLM/RAGFlow. Every inventory outcome, including `retrieved`, SHALL use a deterministic
`local_policy` answer and SHALL NOT call a generation provider or project inventory records to a model.

#### Scenario: Inventory is empty

- **WHEN** no active record matches an explicit inventory query
- **THEN** the system returns the fixed `no_match` local-policy response without calling generation or
  knowledge providers
- **AND** no family record changes

#### Scenario: Repository read fails

- **WHEN** the required inventory repository is unavailable
- **THEN** the system returns the fixed `unavailable` local-policy response without claiming the family
  has no records
- **AND** no external provider is called

### Requirement: Exact inventory provenance SHALL survive replay and lifecycle changes

The system SHALL reuse encrypted `childResourceContext` provenance for inventory turns. A retrieved
inventory source MAY have no events but SHALL retain its exact kind, internal ID, version, and bounded
display-name snapshot. Every inventory turn SHALL persist `usedForGeneration=false`, and its
authenticated client projection SHALL expose `disclosure=not_disclosed`. The client MAY retain the
opaque resource ID required by existing detail navigation, but the WebUI SHALL NOT display it as
content. Replay, refresh, and restart SHALL use the stored snapshot instead of re-reading current
inventory.

#### Scenario: Active inventory is retrieved

- **WHEN** an inventory query retrieves one or more active records
- **THEN** local code renders the bounded saved-resource list without calling the generation provider
- **AND** provenance records `usedForGeneration=false` and public disclosure is `not_disclosed`

#### Scenario: Inventory answer is replayed

- **WHEN** the same successful inventory request is replayed with the same idempotency key
- **THEN** the same bounded sources and disclosure state are returned without another repository or
  generation call

#### Scenario: A referenced item is later archived

- **WHEN** a member opens an older turn after one referenced item is archived
- **THEN** the older turn retains its saved name/version snapshot
- **AND** the archived item is excluded from every new inventory selection

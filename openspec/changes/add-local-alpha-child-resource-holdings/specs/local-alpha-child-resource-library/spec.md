## ADDED Requirements

### Requirement: Each physical resource is an independent record

The system SHALL represent each physical toy or physical book copy as an independent household-scoped
record, even when another record has the same product identity, name, or equivalent ISBN. A new record
MUST NOT inherit or reattach another record's nested history.

#### Scenario: A gifted book is acquired again

- **GIVEN** a book record with reading history has `holdingStatus=gifted`
- **WHEN** the family explicitly creates another copy with an equivalent ISBN under a new attempt
- **THEN** the system creates a different `bookId`
- **AND** the old reading history remains attached only to the gifted record
- **AND** the new record has no reading events or goals inherited from the old record

### Requirement: Holding and lifecycle states are orthogonal

The system SHALL store `holdingStatus=held|sold|gifted` independently from the existing
`status=active|archived`. Changing either state MUST preserve the other state and the purchase fields.

#### Scenario: Filter an active and archived inventory by holding state

- **GIVEN** the household has active and archived records across all three holding states
- **WHEN** a member lists records with only `holdingStatus=held`
- **THEN** both active and archived held records are eligible
- **AND** sold and gifted records are excluded
- **AND** adding a lifecycle filter independently narrows that result

### Requirement: Purchase values use a lossless invariant

The system SHALL store purchase amount as a canonical fixed-decimal string and currency as an uppercase
ISO-4217 code. Amount and currency MUST both be null or both be present. Purchase channel is optional,
and existing acquired date/source fields remain independent.

#### Scenario: Reject an incomplete purchase pair

- **WHEN** a client supplies an amount without a currency or a currency without an amount
- **THEN** the mutation is rejected without changing the resource

### Requirement: Resource payload evolution is backward compatible

The system SHALL continue to read canonical v1 encrypted toy and book payloads, SHALL write new resource
payloads as v2, and SHALL preserve v2 holding/purchase fields when an old client updates a record using
the v1 request shape. This evolution MUST NOT require a SQL migration.

#### Scenario: An old client edits a v2 book

- **GIVEN** a v2 book has non-default holding and purchase fields
- **WHEN** an old client updates its legacy book fields without the v2 extension fields
- **THEN** the system updates the requested legacy fields
- **AND** it writes a canonical v2 payload that preserves all four existing extension fields

### Requirement: Search and duplicate detection cover the household library

The system SHALL search and preflight within the authorized household across active/archived and
held/sold/gifted records unless explicit independent filters narrow the result. Equivalent ISBNs, toy
barcodes, and brand plus complete model SHALL be strong matches; same title/name SHALL be a weak hint;
generic names such as “玩具” SHALL NOT form an effective duplicate.

#### Scenario: A duplicate is outside the first visible page

- **GIVEN** a matching archived record sorts after the first normal list page
- **WHEN** the member runs preflight with an equivalent ISBN
- **THEN** the matching record is returned as a strong candidate
- **AND** no record from another household is read or returned

#### Scenario: A generic toy name is not a duplicate

- **GIVEN** the household already has a toy named “玩具” without barcode or complete brand/model
- **WHEN** another draft is named “玩具” without stronger identity
- **THEN** preflight returns no effective duplicate candidate for that existing record

### Requirement: Duplicate confirmation and create share one attempt

The system SHALL bind preflight and create to the same idempotency attempt. Replaying one attempt after
timeout or an unknown network result MUST return the same committed record and MUST NOT create another
copy. A new copy is allowed only through a new attempt after explicit “仍然新增” confirmation.

#### Scenario: Retry after an unknown create result

- **GIVEN** a create may already have committed but its response was not observed
- **WHEN** the client retries with the same attempt key and identical canonical payload
- **THEN** the system returns the originally committed resource
- **AND** the household contains no additional record from that retry

#### Scenario: Review an old record without losing the new draft

- **GIVEN** preflight presents one or more duplicate candidates
- **WHEN** the member opens an existing record and then returns to the create flow
- **THEN** the unsaved draft and its attempt key are restored
- **AND** create proceeds only after the member explicitly chooses “仍然新增”

#### Scenario: The duplicate snapshot changes before confirmation is submitted

- **GIVEN** the member reviewed candidate A and confirmed its versioned snapshot for one draft and attempt
- **WHEN** another matching candidate appears or the reviewed candidate changes version before create
- **THEN** create rejects the stale confirmation without writing a new record
- **AND** the same attempt may proceed after the member reviews and confirms its current candidate snapshot
- **AND** a replay of an already committed attempt still returns the original record for the same payload

## ADDED Requirements

### Requirement: Record a reminder for each eligible subscription

The private report writer SHALL atomically persist one reminder per eligible subscription generation when the uploader's report enters review. The writer setting SHALL default to disabled.

#### Scenario: Report becomes reviewable

- **WHEN** an ASQ-3 or health exam upload completes with a matched, empty or mismatched prefill result and reminders are enabled
- **THEN** each current, opted-in installation of the active uploader gets a job keyed to that review version and generation
- **AND** repeated completion, transaction rollback and later enrollment create no extra jobs

#### Scenario: Address changes or consent ends

- **WHEN** the owner rotates an address, withdraws consent, loses account access or recovers the account
- **THEN** the old generation loses its routing material and a late registration cannot reactivate it
- **AND** the trusted internal enrollment service requires explicit consent to establish a new binding

#### Scenario: Run the existing worker and Web application

- **WHEN** an existing worker claims work or a user opens their report inbox
- **THEN** report review proceeds with either value of the writer setting and reminder jobs remain reserved for the subsequent delivery implementation

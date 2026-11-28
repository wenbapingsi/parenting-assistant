## ADDED Requirements

### Requirement: Verify a planned transfer at the final source write cutoff

After stopping application and background writes, the operator SHALL retain evidence of the complete source state and verify the candidate against that evidence before exposing the destination to members. The original deployment SHALL retain authority until the candidate passes storage and application checks.

#### Scenario: The destination has independent storage

- **WHEN** the database dump, original files, knowledge state and required key material from the same cutoff are restored to the destination
- **THEN** the candidate can be verified without reading files or contacting a database or provider workspace on the old host
- **AND** deployment-specific addresses can change while the original public sign-in domain and account identities continue to work

#### Scenario: The restoration is incomplete

- **WHEN** a required file, historical key or restored dataset does not match the expected source state, or the expected published version cannot be retrieved
- **THEN** the operator keeps member traffic off the candidate and retains the original deployment data for repair or resumption

### Requirement: Check family workflows before completing a move

The rehearsal SHALL verify family access through the application on the replacement host using synthetic member accounts, persisted provider settings and an independently restored knowledge workspace.

#### Scenario: Family members resume using the service

- **WHEN** the source has stopped and both members sign in at the replacement
- **THEN** they can see their authorized family records and their own private history, the last saved source record is present and a deleted record stays absent
- **AND** downloaded originals match the saved bytes, and a new conversation can cite the exact title and version of a published knowledge source
- **AND** the destination can save and reopen a new record without re-uploading old files or re-entering provider settings

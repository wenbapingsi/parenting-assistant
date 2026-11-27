## ADDED Requirements

### Requirement: Read family conversations manually

The Web console SHALL tell members about family administrator review and provide an administrator-only settings page for bounded, read-only access to other members' conversations in the same household.

#### Scenario: Browse, search and inspect

- **WHEN** an active administrator selects a member or submits keywords from a title, question or answer
- **THEN** the server checks the current family and role, reads a bounded page and matches text deterministically in memory
- **AND** the administrator can continue through pages and open an eligible conversation to inspect its saved questions, answers, feedback and diagnostics

#### Scenario: A family boundary or duty changes

- **WHEN** a member lacking the duty, an administrator from another family or a newly demoted administrator attempts a read
- **THEN** the application discloses no private data, including during pagination
- **AND** the page clears previously rendered details on logout, navigation or failed permission recheck and discards late responses

### Requirement: Audit access and isolate review from model calls

The database SHALL record the authenticated actor, scoped target identifiers, requested operation, timestamp and access result without recording keywords or private text. The review capability SHALL remain separate from model tools, retrieval, memory and the ordinary member workspace.

#### Scenario: Search followed by an assistant question

- **WHEN** an administrator searches another member's private marker and reads a diagnostic, then asks the assistant about that conversation
- **THEN** manual review makes zero provider calls and its terms, hits and diagnostic content are absent from the subsequent model input
- **AND** the administrator's own history remains available to normal conversation requests

#### Scenario: Audit storage integrity

- **WHEN** the controlled database operation authorizes or denies a read
- **THEN** it records the decision without creating a searchable plaintext copy of the conversation, and the runtime role has no direct read or write grants on the audit table

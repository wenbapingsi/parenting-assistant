## ADDED Requirements

### Requirement: Start empty and retain cloud data across redeployment

The service SHALL support starting a new cloud installation without importing local Alpha data. After first use, the application SHALL be replaceable while retaining its durable data and access to the keys needed to read it.

#### Scenario: Set up a new cloud installation

- **WHEN** the administrator configures a provider and an authorized member uploads a report to an empty cloud installation
- **THEN** the provider setting and report are usable through the existing application with no dependency on the local Alpha

#### Scenario: Replace the application independently of its data

- **WHEN** the operator replaces the application instance on the same host and reconnects its persistent stores and key material
- **THEN** an existing member can sign in, open previously saved records, download the original bytes and save a new record
- **AND** the configured provider remains usable through the application

#### Scenario: Redeployment loses its storage binding

- **WHEN** an existing deployment starts with its required database, originals store or decryption keys unavailable
- **THEN** the deployment reports the missing binding and withholds member access without initializing a new household or replacing the existing data

### Requirement: Verify a planned host transfer before cutover

The operator SHALL be able to transfer the state at a coordinated write stop to a replacement host. Verification SHALL cover PostgreSQL, originals, the keys required to decrypt and verify them, provider configuration, and the knowledge engine workspace or a verified reconstruction of its index. The rehearsal SHALL use synthetic data and normal application entry points on B without depending on A's process or local disks.

#### Scenario: Resume family use on B

- **WHEN** writes are paused on A and the operator provisions the replacement using the final consistent state and the original sign-in domain
- **THEN** existing members retain their roles and private conversation history, and can access their authorized child profiles, growth logs, toys, books, activity records and report versions
- **AND** a final record saved before the write stop is present, a record deleted before that point stays deleted, and each member’s ordinary chat history is visible only to its owner
- **AND** the application can download the same report and knowledge original bytes, use the configured provider and retrieve the expected title and exact published knowledge version in a conversation
- **AND** the rehearsal verifies a new authorized write on B before declaring the managed move complete

#### Scenario: Incomplete restoration

- **WHEN** B has missing or inconsistent required state, such as an unavailable historical decryption key, a missing original or a knowledge version that cannot be retrieved
- **THEN** B is withheld from member traffic and A remains authoritative until the operator can verify the complete state

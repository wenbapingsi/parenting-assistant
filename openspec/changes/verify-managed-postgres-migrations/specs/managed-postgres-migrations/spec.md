## ADDED Requirements

### Requirement: Check the platform handoff before writing

The offline command SHALL connect directly as each expected login and verify the PostgreSQL 17 database, schema, ownership, role attributes, effective ACLs and absence of memberships involving any application role. It SHALL support a read-only preflight. Failures SHALL identify the failed check without disclosing credentials or connection strings. Remote connections SHALL verify the TLS chain and server hostname.

#### Scenario: An unsafe handoff is supplied

- **WHEN** the database owner is wrong, a product role has a membership, PUBLIC retains access or an unexpected object is present
- **THEN** the fresh handoff fails before the migration ledger is created

#### Scenario: The operator inspects a valid empty database

- **WHEN** the operator selects preflight on a provisioned database with the four direct logins
- **THEN** the command reports success and leaves the database empty

### Requirement: Apply and attest the existing migrations

The command SHALL use the ordinary owner login and the existing migration runner. It SHALL verify the ordered names and checksums of migrations 0001 through 0018 and attest the runtime, issuer and maintenance contracts using their respective logins. Only a recognized schema and matching ledger may be resumed.

#### Scenario: A migration is retried or resumed

- **WHEN** a valid installation is fresh, already complete or at a recognized migration prefix
- **THEN** the command applies all, zero or only the remaining migrations respectively, and the complete ledger verifies

#### Scenario: A recorded checksum has drifted

- **WHEN** a migration checksum differs from its source file
- **THEN** the command fails and preserves the ledger for investigation

### Requirement: Verify both supported and rejected handoffs independently

CI SHALL verify a simulated platform handoff and separately reproduce the restricted tenant's incompatible role graph. Platform credentials SHALL be confined to fixture preparation. Unexpected failures SHALL fail the check. A successful synthetic run establishes compatibility with the tested handoff contract.

#### Scenario: The tenant creates the roles

- **WHEN** the restricted login tries to assign ownership and database permissions, and PostgreSQL retains the four automatic ADMIN grants
- **THEN** the test verifies the observed ownership and ACL refusals and confirms rejection by the migrator before the ledger exists

#### Scenario: The platform provides an isolated role graph

- **WHEN** the database, schema and logins are pre-provisioned with the required ownership and access
- **THEN** CI exercises the offline command, verifies 18 migrations on first use and zero on replay, and checks runtime data isolation

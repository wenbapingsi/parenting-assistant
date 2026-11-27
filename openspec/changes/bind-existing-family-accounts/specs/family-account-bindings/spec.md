## ADDED Requirements

### Requirement: Preserve account and member identity

The database SHALL bind exactly one independent account identifier to the existing household and member pair of each member of a household that has not been purged. It SHALL create bindings within the same transaction as initial member provisioning and preserve membership, roles and existing privately owned records.

#### Scenario: Upgrade from 0022 with past conversations

- **WHEN** the two members of a household have private conversations before upgrade
- **THEN** both retain their member identifiers, roles and access to their own conversations, each receives a different unclaimed account, and replay preserves both account identifiers

#### Scenario: Install from an empty database

- **WHEN** migration 0023 is installed before members are provisioned
- **THEN** provisioning creates exactly one pending account for each active member and a failed transaction leaves no binding

#### Scenario: Protect stable identifiers on rollback

- **WHEN** a migration transaction fails before its ledger entry is committed
- **THEN** the database retains the previous ledger, data and security settings, and retry can complete the migration
- **AND** after a successful upgrade, a reverse migration refuses to discard existing account identifiers

### Requirement: Respect household and member lifecycle

A revoked member or stopped household SHALL have no eligible account. A purged household SHALL have no account bindings. The runtime, issuer and maintenance logins SHALL have no direct table access to bindings.

#### Scenario: Revoke or stop

- **WHEN** a member is revoked or a household is stopped
- **THEN** the affected accounts become disabled and an unrelated active member's account retains its status

#### Scenario: Purge and replay

- **WHEN** the established maintenance operation purges a stopped household or replays its receipt
- **THEN** that household has no account bindings, and a subsequent upgrade does not recreate bindings for its deleted household marker

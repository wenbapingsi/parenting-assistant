## ADDED Requirements

### Requirement: Govern existing household members

Only active system administrators SHALL manage the roles, administrator duties and revocation of other active members in their own household. The service SHALL maintain one active primary guardian and at least one administrator. Only guardians SHALL hold administrator duties.

#### Scenario: Protect the actor and serving members

- **WHEN** an administrator attempts to change their own family role or duties, revoke themself, demote a serving primary guardian directly or revoke a protected member
- **THEN** the operation is rejected and leaves the household revision and authorization history unchanged

#### Scenario: Use an existing session after a role change

- **WHEN** an administrator grants or removes another guardian's administrator duty
- **THEN** the target's next member management, provider or knowledge configuration request uses the committed duty

### Requirement: Confirm the named primary successor

An administrator SHALL propose an active successor and the serving primary guardian SHALL confirm the named successor at the proposal's exact household revision. The change SHALL atomically assign the previous primary guardian the co-guardian role and confer the primary role on the successor.

#### Scenario: Review a handoff without administrator duties

- **WHEN** the serving primary guardian opens the member settings without administrator duties
- **THEN** they can review the designated successor and confirm the pending proposal, while the roster and audit list remain private to administrators

#### Scenario: Two operations use the same revision

- **WHEN** concurrent requests compete for the same household revision
- **THEN** at most one succeeds and a superseded proposal cannot be confirmed

### Requirement: Keep a scoped authorization history

Every successful change SHALL record the household revision, actor, target, action and timestamp in the same transaction. The Web UI SHALL clear old governance data on account changes or loss of authority. PostgreSQL SHALL restrict direct access and support the established household deletion and recovery contract.

#### Scenario: See earlier authorizations

- **WHEN** an administrator requests earlier audit entries
- **THEN** the service returns at most 30 entries of that household in descending revision order using an exclusive cursor

#### Scenario: Upgrade or recover an installation

- **WHEN** a validated 0021 database upgrades to 0022
- **THEN** existing members and household data retain their evidence, the governance history starts empty, and replay applies no migration
- **AND** a reverse migration refuses to discard any recorded governance action

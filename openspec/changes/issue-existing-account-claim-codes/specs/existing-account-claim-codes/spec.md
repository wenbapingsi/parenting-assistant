## ADDED Requirements

### Requirement: Issue only for an eligible existing member

The offline issuer SHALL issue a code only for the exact active household, active member and pending account supplied by the operator. Codes SHALL have 256 bits of randomness and a database-set lifetime of 15 minutes. Only the digest and expiry SHALL be retained alongside the account's issuance generation.

#### Scenario: Issue without altering identity

- **WHEN** the issuer specifies an eligible household and member
- **THEN** a new code is issued for that account and the member's role, existing login, private data and pending account state are preserved

#### Scenario: Reject a mismatched target

- **WHEN** the member belongs to a different household, has been revoked, the household is stopped or the account is already active
- **THEN** the issuer refuses the operation and leaves other members' codes unchanged

### Requirement: Replace or withdraw the right code

Competing operations SHALL serialize on the target account. Reissue SHALL supersede any previous code for that member. Withdrawal, member revocation, household stop and purge SHALL invalidate any outstanding code for the affected member.

#### Scenario: Reissue while another request targets the same member

- **WHEN** two issuances commit for one member
- **THEN** only the digest of the last committed issuance remains, with an incremented generation

#### Scenario: Withdraw or disable a member

- **WHEN** a code is withdrawn or the member loses eligibility
- **THEN** the stored digest and expiry are cleared and another eligible member's code is unaffected

### Requirement: Deliver codes privately

The operator tool SHALL use a direct restricted issuer connection and write each new code to a new private file. It SHALL report completion without putting the code or database credentials in logs, standard output, or command arguments.

#### Scenario: Abort or lose the database acknowledgement

- **WHEN** the destination already exists, publication fails or the transaction is rejected
- **THEN** the tool reports failure and preserves any previous valid code
- **AND** if the commit outcome is unknown it withholds the success receipt and directs the operator to reissue or withdraw before delivering a code

#### Scenario: Preserve issuance history on upgrade and rollback

- **WHEN** an existing installation upgrades from migration 0023
- **THEN** existing bindings start with no code and reapplying the migration creates none
- **AND** a reverse migration refuses to discard any surviving account's issuance history, including after withdrawal

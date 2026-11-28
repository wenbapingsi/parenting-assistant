## ADDED Requirements

### Requirement: Recheck the report cutoff and restored contents

An operator SHALL be able to assess a fresh offline restore from a v2 bundle using an independently pinned deletion checkpoint, a report keyring and the authoritative database.

#### Scenario: Successful report comparison

- **WHEN** the final authority observation has the same source and a non-earlier WAL position, matching report incarnations and the same household purge evidence
- **THEN** the assessment compares the recovered logical report records, including versions, encrypted structured content, source fingerprints and lifecycle information, with the current authoritative snapshot
- **AND** a passing assessment records its observation time after every surviving original has been authenticated through the existing report reader

#### Scenario: Stale cutoff or data

- **WHEN** the authority or cutoff cannot be verified, a report has been added or deleted, a reused identifier represents another report, or the recovered report state differs
- **THEN** the attempt SHALL finish without a successful assessment receipt

### Requirement: Compare the actual candidate provider credentials

The assessment SHALL validate a bounded provider environment fragment and the vault directory it selects, separately from report backups and key material.

#### Scenario: Credentials selected for recovery

- **WHEN** the candidate fragment selects local-admin generation and local OCR and binds the exact candidate vault
- **THEN** an empty-vault choice requires an empty private directory, and a current-vault choice requires independent matching validated vaults including their secret bytes
- **AND** direct provider environment overrides, stale or withdrawn keys and unsafe file layouts prevent success

#### Scenario: Limit stored evidence

- **WHEN** the assessment completes
- **THEN** the receipt SHALL contain only the credential outcome and the digest of the secret-free environment fragment, with no key, vault fingerprint or report details
- **AND** the restored database stays stopped, a purged household is identified separately and operators must maintain the freeze and verify remaining application state before a cutover

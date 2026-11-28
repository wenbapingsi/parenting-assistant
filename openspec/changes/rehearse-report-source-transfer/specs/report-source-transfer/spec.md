## ADDED Requirements

### Requirement: Verify a synthetic report source transfer

The rehearsal SHALL copy the existing PASQ1 ciphertext for a synthetic ASQ-3 report and a synthetic health exam to a private filesystem BlobStore and restore the exact container into an isolated PostgreSQL target.

#### Scenario: Verify both copies of a report original

- **WHEN** an authorized guardian reads the synthetic source and the rehearsal completes the round trip
- **THEN** the restored ciphertext matches the source byte for byte
- **AND** the original report context and stored fingerprint verify the recovered file

#### Scenario: Reject a mismatched original

- **WHEN** recovered bytes fail verification against their recorded ciphertext identity, report context or existing fingerprint
- **THEN** the transfer fails verification and preserves the authoritative source

### Requirement: Preserve report access and business state

The rehearsal SHALL exercise the existing report authorization boundary and leave the original report row's source bytes, fingerprint and business version unchanged in the disposable database.

#### Scenario: Exercise existing guardian and caregiver roles

- **WHEN** the primary guardian, co-guardian and caregiver request the synthetic original
- **THEN** both guardians can retrieve the same original and the caregiver is denied access

#### Scenario: Complete the rehearsal without switching the authoritative source

- **WHEN** the synthetic object has been read back and reverse-imported
- **THEN** the report retains its original source, fingerprint and business version
- **AND** normal report downloads continue through the existing repository

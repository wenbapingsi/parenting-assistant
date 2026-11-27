## Why

Family members share daily observations. The family needs caregivers to be able to correct entries and both guardians to remove mistaken records, while reserving lifecycle decisions for the primary guardian.

## What Changes

- Apply the approved ADR-0004 actions to growth journals, toys, books, ability links, challenges, goals and play or reading events.
- Return per-action permissions on collection and detail reads. Apply them in the Web controls, API and transactional repositories.
- Add 0021 to enforce deletion and lifecycle grants in PostgreSQL and update the matching migration and recovery tools.

## Capabilities

### New Capabilities

- `growth-record-authority` defines how members maintain shared growth records.

## Impact

Existing household, identifiers, ciphertext, creator, revisions, references and event dates remain intact. Caregiver access can be exercised with synthetic membership. Third-member invitation and authentication belong to ADR-0005.

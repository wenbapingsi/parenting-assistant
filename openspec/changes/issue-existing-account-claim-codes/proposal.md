## Why

Each existing member needs a private, short-lived way to start enrolling a credential against their own account while keeping their original family records.

## What Changes

- Give the offline database issuer scoped operations to issue, replace and withdraw a claim for a specific pending account.
- Deliver a random claim code in a new private file and return its expiry separately. Retain the current Web login until credential verification and atomic claim consumption are implemented.

## Capabilities

### New Capabilities

- `existing-account-claim-codes` covers offline issuance, replacement, withdrawal and lifecycle handling.

## Impact

Migration 0024 extends account bindings, catalog attestation and offline recovery contracts. The CLI uses a direct issuer connection. Existing family authorization and private conversation ownership stay attached to their member IDs.

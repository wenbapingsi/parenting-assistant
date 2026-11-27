## Why

A parent will need the same account on the Web and a future phone without losing household records or changing who owns earlier private conversations.

## What Changes

- Create a stable account for each existing member of households that have not been purged, and when provisioning a new member.
- Preserve existing membership, roles, private conversation ownership and current login. Extend managed migration checks, catalog verification and recovery tooling to include the new bindings.

## Capabilities

### New Capabilities

- `family-account-bindings` establishes the account-to-member relationship for subsequent authentication.

## Impact

PostgreSQL migration 0023, the local upgrade and offline tools, migration CI and operating instructions change together. Credential enrollment, devices and invitations follow separately under ADR-0005.

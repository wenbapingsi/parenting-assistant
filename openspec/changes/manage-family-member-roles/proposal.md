## Why

The family needs to change responsibilities after setup while retaining a primary guardian, an administrator and a record of who approved each change.

## What Changes

- Add scoped member management and paged authorization history to the Web settings and both API prefixes.
- Require a named successor and confirmation from the serving primary guardian for a handoff.
- Serialize changes by household revision in PostgreSQL and use current administrator duties for existing services.

## Capabilities

### New Capabilities

- `member-governance` manages existing household members and the primary guardian handoff.

## Impact

Migration 0022 adds the governance ledger and controlled functions. Member invitations and third-member login remain with ADR-0005. Application and recovery tooling require the matching ledger version.

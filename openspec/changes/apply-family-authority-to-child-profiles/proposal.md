## Why

The approved member roles distinguish editing a child’s identity from confirming an existing profile. The pilot previously inferred those permissions from a spouse identifier and reused one edit flag in the browser.

## What Changes

- Persist family roles and system administration as separate fields on household membership.
- Use operation-specific grants for child profiles, their review items and browser controls.

## Capabilities

### New Capabilities

- `family-member-authority` defines member authority and its first runtime consumer, child profiles.

## Impact

Migration 0019 extends the current pilot ledger. The operator upgrades a stopped installation before starting the matching binary. Further work will connect reports, resource libraries, role management and human-only chat review.

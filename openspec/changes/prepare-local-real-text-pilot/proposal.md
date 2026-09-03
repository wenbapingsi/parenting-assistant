## Why

The retained local Docker stack is intentionally synthetic-only. Before any real family text can be
considered, the repository needs one code-owned description of the proposed pilot boundary and one
disclosure-safe command that shows every unopened release gate. Without that control plane, a local
configuration change could be mistaken for authorization to enter real data.

## What Changes

- Add a planning manifest for a future pilot limited to one household, the husband and wife, text
  input, and a local authenticated pull surface.
- Add a preflight-only command whose result is permanently `ready: false`, `runnable: false`, and
  `acceptsFamilyData: false` in this change.
- Make the unreleased planning flag reduce normal application readiness and reject composition with
  every existing runnable synthetic profile.
- Publish a fixed gate inventory covering field classification, retention, immediate deletion
  stop-use, physical purge, backup/restore, active RLS roles, key custody, isolation tests, full log
  scanning, provider-data handling, family consent, pediatric review, zero egress, and release review.
- Document that a zero-provider pilot still requires an explicit provider-data-handling scope
  attestation; absence of configured providers is not itself evidence that no provider path exists.

### Non-goals

- No real family data entry, storage, import, seed, fixture, or migration.
- No Docker/Compose real-data profile, listener, database connection, filesystem write, or network
  probe.
- No model generation, official channel, external delivery, voice/ASR, OCR, web retrieval, proactive
  message, or ordinary health-answer capability.
- No claim that the current deletion, purge, restore, RLS, key-management, logging, consent, or
  safety implementation is sufficient for a real-data release.

## Capabilities

### New Capabilities

- `local-real-text-pilot`: A code-owned target-scope manifest and permanently fail-closed local
  preflight inventory for a future, separately reviewed family-data release.

### Modified Capabilities

None. This preparation change does not activate or weaken an existing runtime capability.

## Impact

- Adds a configuration field that defaults false and cannot enable the pilot.
- Adds a read-only `local-ops` command and root npm script that print fixed, non-secret JSON.
- Adds no runtime entrypoint or dependency and writes no database or filesystem state.
- Requires a later OpenSpec change and independent evidence review before any gate can become green
  or any component can accept family data.

## Superseded implementation note (2026-08-28)

This proposal remains the historical preflight change; its completed scope and task meaning are not
rewritten. Current HEAD is further along through `implement-local-pilot-durable-auth`: the isolated
catalog is four business tables plus ledger with 15 policies and migrator/issuer/runtime direct-role
separation; concrete proof consumption, principal-bound request derivation, and authority-locked
reply policy now exist. The pilot still has no runnable entrypoint/composition, every one of the 14
real-data gates remains pending, and preflight remains false/false/false.

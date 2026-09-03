## Why

The preceding local real-text pilot checkpoint had an exact FORCE-RLS database, offline spouse
provisioning, PAF2 private turns, strict secret-file parsing, and an uncomposed HTTP kernel. It was
intentionally not runnable: login proof consumption and request-ID derivation were fake ports, and
the route ran local safety before the repository obtained the durable household/member authority
locks.

This change closes those preparation-layer gaps without adding a listener, Compose service, real
family data, provider, channel, queue, or dynamic Skill capability.

## What Changes

- Extend the standalone pilot database contract with a body-free, member-bound proof redemption
  ledger and exact catalog/RLS/ACL attestation.
- Add an offline issuance/registration boundary and a concrete runtime consumer that validates all
  proof bindings and atomically consumes one exact proof while revalidating active member authority.
- Replace the fixed fake request-ID derivation with a purpose-separated, principal-bound keyed
  implementation whose output is deterministic across process restarts.
- Move code-owned local reply policy execution inside the same authority-locked critical transaction
  that persists the encrypted private turn.
- Add bounded operation deadlines, cancellation propagation, concurrency/restart/replay tests, and
  direct-credential PostgreSQL evidence.
- Keep composition truth explicit: proof consumption and request-ID derivation are exact concrete
  classes, while the session codec, turn repository, and their underlying provider remain
  structurally injected and are not yet bound to reviewed real PostgreSQL credentials.
- Keep the pilot manifest `ready=false`, `runnable=false`, and `acceptsFamilyData=false`.

### Non-goals

- No HTTPS listener, runtime entrypoint, Docker Compose service, secret tmpfs/bootstrap, UI, proof
  delivery CLI, recovery UI, export, deletion receipt, purge, backup, or release activation.
- No provider, channel, Redis, queue, worker, object storage, network fetch, external model, or
  dynamic Skill execution.
- No real family or child content in source, fixtures, CI artifacts, logs, or databases.

## Capabilities

### New Capabilities

- `local-pilot-durable-auth`: Durable single-use login proof redemption, principal-bound idempotency,
  and authority-atomic local turn processing for an uncomposed pilot kernel.

### Modified Capabilities

None. The existing real-data preflight remains fail-closed.

## Impact

- Changes only the standalone pilot migration/catalog and narrow pilot DB/API modules.
- The standalone catalog is now four business tables plus its migration ledger, 15 exact RLS
  policies, and four attested functions under role-separated migrator/issuer/runtime direct
  credentials.
- Direct-credential PostgreSQL 17 evidence passes 16/16 across five pilot live files; focused
  `pilot-api` evidence passes 41/41.
- Those counts and the then-structural composition boundary are historical evidence for this
  change; `compose-exact-unlistened-local-pilot` supersedes them without changing this change's
  preparation-only scope.
- Does not create an application entrypoint or authorize real data.

## Why

The durable-auth preparation slice left three runtime capabilities structurally substitutable: the
session codec, private-turn repository, and PostgreSQL connection provider. It also loaded only six
secret files, reused no independently reviewed request-coordinate secret, and had no route-level
evidence that the HTTP kernel reached the reviewed PostgreSQL 17 role/catalog boundary.

This change seals those gaps at an exact composition boundary while deliberately remaining
unlistened and preparation-only.

## What Changes

- Extend the exact POSIX secret bundle to seven files by adding an independent 32-byte request-ID
  derivation key, brand the active loader result, and clear the source bundle before the first
  asynchronous database operation.
- Add an exact runtime database bundle that owns one fixed direct-runtime PostgreSQL pool, validates
  canonical DSN coordinates, pins transport/session settings, performs startup role/catalog
  attestation, uses one-shot destroyed connections, and exposes only proof consumption plus its own
  private-turn repository.
- Exact-bind the HMAC session codec and code-owned local reply policy, and require proof consumption
  and private turns to come from the same exact runtime database bundle.
- Add one exact factory that constructs the Fastify application for caller-controlled in-process
  injection. Fastify creates its internal unbound server object, but this change never calls
  `bind`, `listen`, or otherwise opens a listening/server socket. It does open the reviewed
  PostgreSQL client connection.
- Add real route-to-PostgreSQL 17 evidence using random test-only roles/database/schema and synthetic
  text, including proof/session/turn flow, replay, spouse isolation, revocation, and deletion.
- Keep `ready=false`, `runnable=false`, `acceptsFamilyData=false`, and all 14 real-data gates pending.

### Non-goals

- No `index.ts`, executable entrypoint, listener, bound port, health route, TLS ingress, environment
  loader wiring, secret tmpfs/bootstrap, Docker Compose service, dedicated volume, or zero-egress
  composition.
- No real family/child data, provider, model call, channel, Redis, queue, worker, outbox, object
  storage, external network effect, or executable Skill capability.
- No deletion API/receipt, physical purge, backup/restore, consent, retention approval, operational
  log scan, or pilot release.

## Capabilities

### New Capabilities

- `exact-unlistened-local-pilot`: Exact secret/runtime/session/repository composition and synthetic
  route-to-PostgreSQL evidence without a runnable network surface.

### Modified Capabilities

None. The existing real-data preflight remains fail-closed.

## Impact

- Changes only the pilot config/DB/API preparation boundaries, tests, and their documentation.
- Closes the preceding structural composition evidence gap; it does not close deployed custody,
  HTTPS/Compose, deletion/purge/restore, zero-egress, or any of the 14 release gates.
- Does not create a runnable pilot and does not permit real data.

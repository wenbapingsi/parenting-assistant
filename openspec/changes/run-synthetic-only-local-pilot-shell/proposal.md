## Why

The preceding exact local-pilot composition bound reviewed secrets, authentication, private turns,
and a direct PostgreSQL runtime, but deliberately ended before a listening socket or deployment
boundary. This change adds the next safe increment: a runnable shell that proves local HTTPS and
container isolation without accepting family data.

## What Changes

- Add one code-owned synthetic HTTPS profile with fixed loopback audience, database coordinates,
  two synthetic principals, and a digest-pinned public fixture.
- Copy the seven Docker-mounted source secrets into an exact app-owned tmpfs snapshot, load the
  existing exact secret bundle, construct TLS and database capabilities, and delete the app-owned
  copies before listening.
- Bind a TLS 1.3 Fastify listener through one parameterless synthetic entrypoint. Reject every turn
  except the reviewed fixture before authentication, request derivation, reply policy, encryption,
  or PostgreSQL work, and never return a stored turn that does not match the reviewed fixture and
  fixed local reply.
- Add a standalone three-service Compose candidate containing PostgreSQL, the pilot API, and a
  dedicated secret-free TCP ingress. PostgreSQL uses an external preinitialized volume; only the
  ingress publishes `127.0.0.1:3443`; the runtime and ingress use separately inventoried minimal
  images and three exact fixed networks.
- Add static and daemon-backed evidence for both image inventories, TLS, lifecycle cleanup, storage
  isolation, exact service/network attachment, protected-address denial, and the authenticated
  boundary of any ingress path reachable from another same-host Docker bridge.
- Keep the real-text preflight `ready=false`, `runnable=false`, `acceptsFamilyData=false`; all real
  data gates remain pending.

### Non-goals

- No real family or child text, general local input, provider/model call, channel, Redis, queue,
  worker, outbox, object storage, or executable Skill.
- No runtime migration, provisioning, proof issuance, administrator credential, or automatic
  creation/deletion of the external PostgreSQL volume.
- No deletion/export/physical purge, retention approval, backup/restore, family consent, or release
  approval for real data.

## Capabilities

### New Capabilities

- `synthetic-only-local-pilot-shell`: Code-owned HTTPS and isolated three-service deployment evidence
  that admits only one reviewed public fixture.

### Modified Capabilities

None. The local real-text pilot remains unreleased and fail-closed.

## Impact

- Adds a synthetic-only listener, distinct runtime/secret-free-ingress images, an exact
  three-service/three-network Compose boundary, operations gates, and tests.
- Does not activate the local real-text profile or authorize use of an existing database/volume.
- Establishes deployment evidence that later real-data work may reuse only after the remaining
  lifecycle, consent, safety, and release gates are independently closed.

## Context

The prior route kernel had durable single-use proof redemption, principal-bound request coordinates,
authority-atomic local reply persistence, and cancellation. Its construction boundary still accepted
structural session/repository/provider substitutions, so isolated DB and route tests did not prove
that one reviewed runtime credential served both proof redemption and private turns.

The secret reader also returned six files. Request-coordinate derivation requires an independent key
rather than reuse of the proof, session, or PAF2 material.

## Goals / Non-Goals

**Goals:**

- Admit only an active exact seven-file secret bundle and exact branded runtime components.
- Ensure proof consumption and private turns share one attested direct-runtime PostgreSQL pool.
- Bind the secret DSN to separately supplied runtime role and deployment host/port/database
  coordinates before opening the pool.
- Clear source and derived key ownership deterministically on success, partial construction failure,
  application close, cancellation, and runtime disposal.
- Prove the full Fastify route path against PostgreSQL 17 using synthetic-only data.

**Non-Goals:**

- Listening, ingress TLS, container composition, secret provisioning, or release activation.
- Treating a local test DSN or caller-supplied deployment coordinates as the future code-owned
  production deployment profile.
- Closing data-lifecycle, safety, consent, egress, or release-review gates.

## Decisions

### The secret boundary contains exactly seven independent files

The loader admits only `database-url`, `paf2-keyring.json`, `proof-signing-key`, `request-id-key`,
`session-signing-key`, `tls-certificate.pem`, and `tls-private-key.pem` in the existing app-owned
POSIX custody shape. The three 32-byte HMAC inputs and every PAF2 master key must be byte-distinct.
The returned object has a private active brand, frozen non-enumerable accessors, redacted errors and
serialization, and rejects structural copies, forged prototypes, getters, extra files, links, and
unsafe ownership/modes.

The exact factory synchronously lets reviewed constructors copy/derive only the key material they
need, captures the unavoidable JavaScript DSN string, and disposes the source bundle in a `finally`
before the first database `await`. It deliberately never reads the TLS getters because this change
has no ingress. A JavaScript string cannot be overwritten in place; disposal disconnects the source
wrapper from its DSN and the runtime pool retains only the necessary driver copy.

### One exact database bundle owns proof and turn persistence

`LocalPilotRuntimeDatabaseBundle` is privately branded and frozen. Its public surface exposes only
`consumeLoginProof`, its internally constructed `turns` repository, and idempotent asynchronous
`dispose`; it does not expose a `Pool`, `{ connect }`, transaction port, migration authority, or
generic queryable.

Before pool creation, the factory accepts only a canonical `postgresql:` URL with an exact encoded
runtime username, non-empty password, exact host, explicit port, exact single database path, no
query/fragment/alternate host/IPv6 override, plus separately supplied exact issuer/runtime/schema
coordinates. `localhost` aliases are rejected. The deployment coordinates are explicit inputs only
for this unlisted preparation slice; a future runnable entrypoint must code-own its reviewed profile
rather than promote arbitrary input to deployment authority.

The pool fixes maximum/minimum size, connection lifetime, connect/query/statement/lock/idle-
transaction timeouts, UTF-8, application name, exact `search_path`, `ssl:false`, and PostgreSQL
negotiation. Explicit pool properties override poisoned `PGSSLMODE`/related environment defaults.
Startup reuses the established direct-runtime catalog/role attestation and additionally verifies the
fixed session settings and absence of SSL on this loopback-only preparation connection.

Every startup/proof/turn checkout is one-shot and destroyed rather than returned for reuse. Abort,
late connect, construction failure, active disposal, and ordinary close destroy or end all owned
connections. Disposal synchronously rejects new work, clears derived PAF2 keys, then awaits bounded
pool shutdown.

### Exact application composition seals same-bundle authority

The code-owned local reply policy, HMAC proof codec/consumer, HMAC session codec, HMAC request-ID
deriver, PAF2 field protector, and runtime database use private runtime-instance guards. The DB-backed
proof consumer accepts only the exact runtime database bundle. `buildLocalPilotApp` accepts that same
bundle and derives the private-turn repository from it; a proof consumer bound to any other exact
bundle is rejected. Structural lookalikes and copied/spread/prototype-forged options are rejected.

The exact root transfers derived capability ownership into one Fastify close chain. Partial failure
continues inverse cleanup even when one disposer throws. The source secret bundle is always disposed
on success and every failure path.

### “Unlistened” means no bound server socket, not no Fastify server object or DB client socket

Calling `Fastify()` creates Fastify's internal Node server object. This change returns that unbound
application for controlled `inject()` tests but includes no `index.ts`, `.listen()` call, port bind,
or inbound/listening-socket path. It does open the reviewed PostgreSQL client connection. It also
does not wire the loaded TLS certificate/private key. Consequently
this is stronger composition evidence, not a locally runnable service.

### Route-to-PostgreSQL evidence stays synthetic and disposable

The live test creates random PostgreSQL roles, database, schema, and passwords under the fixed local
PostgreSQL 17 test base URL. It installs/provisions the exact catalog, registers body-free proofs with
the issuer credential, loads the exact seven-file bundle, and exercises login, private-turn POST and
GET through Fastify injection into the exact runtime credential.

It proves same-principal replay, spouse separation under the same idempotency key, durable proof
replay rejection, revoked-member rejection, deleting-household rejection, and encrypted database
persistence using fixed synthetic text. Cleanup removes only the random test boundary. This evidence
does not prove secret tmpfs custody, a deployed volume, TLS ingress, network denial, or real-data
operations.

### Preparation and release state remain separate

The preflight manifest remains `ready/runnable/acceptsFamilyData=false`, and every one of its 14 gates
remains pending. Closing a prior structural-binding blocker is not equivalent to closing
`active_rls_roles`, `keyring_secret_files`, `negative_isolation`, `deletion_stop_use`, or any other
release gate because no candidate deployment exists.

## Risks / Trade-offs

- PostgreSQL itself uses immutable JavaScript DSN strings; byte-buffer zeroization cannot erase
  strings already copied into the driver. The boundary minimizes ownership and forbids disclosure,
  but a future bootstrap must also control process diagnostics and memory lifetime.
- `ssl:false` is valid only for this exact loopback/container preparation boundary. The released
  loopback API still requires reviewed HTTPS ingress, and a non-loopback database deployment would
  require a different reviewed transport decision.
- A pool of maximum two connections improves bounded concurrency but does not itself prove admission
  control, load behavior, or safe operational recovery.
- Point-in-time startup attestation cannot prevent later catalog/privilege drift; operational drift
  detection remains a release concern.

## Migration Plan

There is no deployed pilot and no real data. Run only synthetic tests against random disposable
PostgreSQL boundaries. Do not migrate, copy, or reinterpret existing synthetic volumes as a pilot
volume.

## Open Questions

- The code-owned hostname/port/database profile and secret bootstrap shape for a future Compose
  candidate remain for a later runnable change.
- HTTPS termination, container network denial, proof delivery UX, deletion/purge/restore, and final
  session lifecycle remain outside this change.

## Why

The standalone pilot database now proves a three-table FORCE-RLS contract, exact runtime
attestation, one-shot principal transactions, PAF2 private turns, and strict secret-file parsing.
It still has no reviewed way to create exactly one two-member household or to expose an
authenticated local HTTP boundary. Composing a listener before those boundaries exist would turn
caller-supplied identity context into runtime authority.

This change adds the next preparation layer without making the pilot runnable: an owner-only,
empty-boundary provisioning primitive and an injectable Fastify route kernel whose authentication,
session, idempotency, and private-turn dependencies remain explicit. There is no entrypoint,
listener, Docker service, environment activation, provider, channel, queue, or network client.

## What Changes

- Add a one-shot provisioning primitive that creates exactly one active household plus the fixed
  husband and wife members in an empty, fully attested pilot database.
- Add the minimum owner-only RLS policy required for that provisioning transaction without widening
  the runtime role's ACL.
- Add an independent pilot API package containing strict login, private-turn submission, and exact
  private-turn retrieval routes.
- Require login proof verification and durable atomic single-use consumption through an injected
  port; an in-memory or stateless replay set does not satisfy the contract.
- Issue short, audience-bound, signed sessions with CSRF binding while deriving principal and turn
  idempotency coordinates on the trusted host.
- Run only local safety with ordinary health answers disabled and persist a deterministic local
  response through the existing private-turn repository port.
- Keep the existing pilot manifest not ready, not runnable, and unable to accept family data.
- Record direct-credential PostgreSQL 17 provisioning evidence (15/15) and dependency-injected API
  session/route evidence (17/17) without treating either as a real-data release gate.

### Non-goals

- No proof issuer, proof ledger, runtime proof consumer, offline CLI, UI, listener, HTTPS server,
  Compose file, role bootstrap, or secret mount is activated.
- No real family text may be supplied to tests or the uncomposed route kernel.
- No external model, Skill, channel, Redis, worker, object storage, filesystem, or network effect is
  added.
- No real-data, retention, deletion, backup, RLS-role, secret-custody, consent, or release gate is
  closed.
- No `index.ts`, socket listener, health route, Compose service, proof issuer, proof ledger, or
  durable proof-consumer implementation is added. The proof consumer used by route tests is a
  process-memory fake only.
- No concrete host request-ID deriver or HTTP spouse/same-key isolation proof is added; repository
  scoped-ID tests remain lower-level evidence.

## Capabilities

### New Capabilities

- `local-pilot-auth-kernel`: Exact offline authority bootstrap and an uncomposed same-origin local
  authentication/private-turn HTTP kernel.

### Modified Capabilities

None. The existing preflight-only pilot remains permanently fail-closed.

## Impact

- Adds a narrow pilot provisioning repository and direct-credential tests under `packages/db`.
- Adds a new dependency-minimal `apps/pilot-api` package with only injectable routes and tests.
- Adds no runtime entrypoint or deployment artifact.
- Supplies reviewed contracts that a later proof-consumption store, secret bootstrap, HTTPS listener,
  and isolated two-service Compose candidate must satisfy.

## Superseded implementation note (2026-08-28)

This proposal remains the historical auth-kernel change; its original completion semantics are not
rewritten. `implement-local-pilot-durable-auth` now supplies the formerly missing fourth proof table,
15-policy exact catalog, issuer/runtime split, concrete HMAC proof consumer and principal-bound
request-ID deriver, authority-locked reply policy, and fixed cancellation. There is still no
index/listener/HTTPS/Compose/secret bootstrap or route→real-PG credentialed composition, so no
real-data gate or runtime is activated.

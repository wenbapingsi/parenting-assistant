## Context

The pilot database schema is deliberately isolated from the default application migrations. Its
runtime role is a direct non-owner login with exact FORCE-RLS policies and column grants. A
principal transaction propagates household/member coordinates but does not authenticate them. The
private-turn repository re-locks active household and member authority before fingerprinting,
encryption, lookup, or persistence.

The next safe boundary must preserve those properties. In particular, an HTTP body, cookie payload,
model result, Idempotency-Key, or caller-selected UUID cannot become a principal or database primary
key without trusted verification and derivation.

## Goals / Non-Goals

**Goals:**

- Provision exactly one household and exactly two fixed relationship members through the isolated
  owner/migrator identity.
- Define strict same-origin HTTP routes whose principal comes only from an authenticated session.
- Make proof consumption, session issuance/verification, idempotency derivation, and turn storage
  explicit typed boundaries.
- Keep all content processing local and deterministic with health answers disabled.
- Prove dependency absence and fixed error/no-store behavior before any listener exists.

**Non-Goals:**

- Activate the route kernel, load secret files, bind a socket, or add a Docker service.
- Treat a signed proof as single-use without a durable atomic redemption record.
- Implement user-facing account recovery, logout, export, deletion receipt, purge, backup, or UI.
- Add external AI, channel delivery, Skills, queueing, or network access.

## Decisions

### Provision only an empty, exact database boundary

The provisioner accepts three server-generated canonical UUIDv7 coordinates: household, husband,
and wife. Relationship values are code-owned. It acquires and destroys one direct migrator
connection, verifies the exact installed pilot catalog and role boundary, opens a serializable
transaction, takes a stable advisory lock and table locks, and requires counts `0/0/0` before
inserting `1/2/0`. It never adopts, overwrites, deletes, or treats an exact retry as success.

FORCE RLS also applies to the table owner. The pilot DDL therefore contains command-specific
owner/migrator INSERT policies for household and member provisioning. They do not name the runtime
role, grant runtime mutation authority, or permit turn insertion by the owner through this API.
While holding the exclusive locks, the provisioner temporarily changes all three tables from
`FORCE` to `NO FORCE` only to perform owner-visible exact emptiness/final `1/2/0` checks, restores
`FORCE` before inserts and again before commit, and re-attests the full catalog after restoration.
No runtime session can observe that locked transaction, and rollback restores every flag. This
temporary owner inspection is part of the exact reviewed bootstrap, not a runtime bypass.

The primitive returns only frozen principal coordinates. It accepts no names, child data, text,
proof, key, URL, reason, metadata, or role array, and every error is one fixed content-free code.

### Authentication proof consumption is a durable port contract

`POST /pilot/v1/auth/sessions` accepts one bounded opaque proof. The route can call only a
`LocalPilotProofConsumer` that atomically validates the exact version/audience/purpose, signature or
MAC, issue/not-before/expiry time, member version, and nonce, consumes that nonce exactly once in
durable state, and returns the trusted household/member coordinates. A stateless verifier, process
memory set, cache-only record, or caller-provided coordinates do not implement this port.

This change deliberately does not implement the proof ledger or issuer. Therefore the API kernel
cannot be safely composed or started after this change alone.

The route tests use a process-memory `Set` only as a fake implementing the typed interaction. It does
not establish persistence, restart survival, concurrent atomic consumption, or a runnable proof
implementation and must never be imported by a future entrypoint. A future concrete consumer must
atomically validate `iat`/`nbf`/`exp`, `jti`, active member/version and every fixed proof binding while
durably consuming the nonce.

The host request-ID derivation is also only a typed port in this change. Route tests return one fixed
UUIDv7 for one principal; they do not prove spouse/same-key separation through HTTP. The repository's
scoped internal-ID tests remain lower-level evidence, not a substitute for a concrete
principal-bound host deriver and end-to-end negative test.

### Sessions are short, signed, audience-bound capabilities

After proof consumption the host creates a high-entropy session ID and CSRF secret. A distinct
session key authenticates a canonical, versioned payload bound to the exact audience, principal,
issued/not-before/expiry times, session ID, and CSRF fingerprint. Sessions last at most 15 minutes.
The cookie is `__Host-` scoped, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, and has no Domain.

Every turn request verifies the session, then relies on the repository's same-transaction active
household/member locks. Thus an unexpired cookie cannot override deletion or revocation. There is no
logout claim: a stateless cookie is invalidated by expiry, signing-key rotation, or durable authority
revocation, and a future durable session implementation requires a separate contract.

### Host derives principal and idempotency coordinates

Requests never carry household or member IDs. `POST /pilot/v1/private-turns` requires a bounded
opaque `Idempotency-Key`, but the client value is not used as a UUID or database key. A trusted,
purpose-separated host derivation binds it to the authenticated household/member and produces the
canonical UUIDv7 request coordinate consumed by the repository. Same principal/key/body replays are
200; new writes are 201; same principal/key with changed text is a fixed 409.

### HTTP surface is exact and same-origin

The kernel fixes the future origin to loopback HTTPS. All requests require one exact Host and
same-origin Fetch Metadata. Mutations additionally require the exact Origin. Private-turn mutation
requires constant-time CSRF verification. CORS, `OPTIONS`, `HEAD`, alternate hosts, plaintext-origin
claims, duplicate security headers, unknown JSON fields, oversized input, and caller identity fields
are rejected before a repository call.

Responses use no-store security headers and fixed body-free errors. Login returns only CSRF and
expiry. Turn submission returns only the host request coordinate and creation time; exact GET may
return that member's own request/reply. Missing, malformed, cross-member, revoked, or deleted results
share the same 404 boundary where applicable.

### Reply processing remains local and effect-free

The kernel calls the code-owned safety control plane with `healthAnswersEnabled: false`. Safety
routes use their fixed local templates. Non-health `continue` receives one fixed unavailable
response. The only persistence port is the private-turn repository. The package has no provider,
channel, Agent, Skill, queue, worker, outbox, network-client, secret-loader, or filesystem import.

The package intentionally has no `index.ts`, `.listen()` call, health route, secret loading, or
Compose service. Its only construction path in this change is `buildLocalPilotApp(...)`, exercised
with Fastify injection under fake ports.

The current POST order is session/CSRF verification, then local `evaluateSafety`, then
`turns.store`, whose transaction locks and revalidates the active household/member. A deletion or
revocation committed after session issuance can therefore cause old-session text to enter the local
safety function before storage rejects it. Because this change has no entrypoint, the kernel may
remain preparation evidence, but a future runnable composition must move the code-owned reply policy
inside the same authority-locked critical transaction (or provide an equivalent reviewed atomic
boundary). A separate preflight check cannot close this race or `deletion_stop_use`.

### Evidence remains preparation-only

The offline direct-credential PostgreSQL 17 provisioning suite passes 15/15, covering the exact
empty-boundary `1/2/0` bootstrap, refusal/non-adoption, one-shot connection destruction and runtime
isolation. The API session/route suites pass 17/17, including transport/session/CSRF/idempotency,
local safety, inactive-authority exact-GET minimization, exact pull, response minimization and
dependency-absence behavior. These counts are implementation evidence only: proof state is a memory
fake, request-ID derivation is a one-principal fixed fake, and there is no index, listener, Compose
service, or reviewed full composition.

The 2026-08-28 independent review reports P0=0/P1=0 for this uncomposed preparation slice only. It
does not approve a listener or real data; durable proof/catalog extension, concrete request-ID
derivation and HTTP spouse isolation, authority-atomic reply policy, secret/pool/HTTPS/Compose
composition, and all 14 real-data gates remain runnable blockers.

## Risks / Trade-offs

- The proof-consumer interface is faked by tests. Static dependency checks and the lack of an
  entrypoint ensure that a fake cannot become a runnable composition; a later integration must prove
  real durable redemption.
- The route/repository split does not make local safety part of the authority-locked transaction.
  This is acceptable only while uncomposed; a runnable candidate must close that ordering gap rather
  than infer authority from a preflight or still-valid cookie.
- Short stateless sessions cannot be individually logged out. The first candidate instead relies on
  short expiry, key rotation, and per-request durable authority locks. Adding durable session state
  requires a separate migration and threat model.
- An Idempotency-Key is attacker-controlled input. Purpose-separated host derivation and principal
  binding prevent it from becoming a global primary-key oracle, while request-content conflict
  detection remains in the repository.
- Provisioning is intentionally install-once. Lost output requires operator recovery, not automatic
  database adoption or secret recreation.

## Migration Plan

There is no deployed pilot. The owner policy and provisioning primitive update the unpublished,
standalone pilot contract and its exact attestation evidence. They are not discoverable by the
default application migration runner. No runtime migration or family data is present.

## Open Questions

- The durable proof ledger/issuer and recovery lifecycle remain unimplemented.
- Durable proof redemption requires a later reviewed extension and re-attestation of the current
  exact three-table catalog; it cannot be introduced as an unreviewed hidden fourth table.
- The concrete principal-bound request-ID deriver and spouse/same-key HTTP negative remain
  unimplemented.
- The exact offline secret-transfer UX remains unselected.
- The secret tmpfs bootstrap, direct-credential pool construction, HTTPS listener, dedicated image,
  and isolated two-service Compose candidate remain a later change.
- Deletion receipt, physical purge, export, backup/restore, retention, consent, and release review
  remain mandatory before real family text.

## Superseded implementation note (2026-08-28)

The fake proof consumer, fixed fake request-ID deriver, three-table catalog, and safety-before-lock
statements above describe this change at completion. Current HEAD supersedes them through
`implement-local-pilot-durable-auth`: four business tables plus ledger, 15 policies, three direct
roles, concrete proof/deriver, authority-atomic reply policy, and 10-second operation cancellation.
The remaining runnable blockers are exact session codec/turn repository/provider binding to reviewed
credentials, secret tmpfs/bootstrap, HTTPS/Compose, deletion/purge/restore, and all 14 real-data
gates.

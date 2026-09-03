## Context

The preceding proof-consumer and request-ID-deriver interfaces were semantic boundaries backed only
by test fakes. The exact pilot database contained households, members, turns, and its migration
ledger; there was nowhere compliant to record proof issuance or atomic redemption. The preceding
POST route also evaluated local safety before `PgLocalPilotTurnRepository` locked active household
and member authority, so deletion or revocation could linearize before local plaintext processing
began.

This change implements those three preparation-layer boundaries. The result remains uncomposed and
non-runnable: there is no listener or secret bootstrap, and the HTTP construction boundary has not
yet sealed the session codec, turn repository, or underlying PostgreSQL provider to exact reviewed
runtime implementations and credentials.

## Goals / Non-Goals

**Goals:**

- Store only bounded proof coordinates/digests and fixed lifecycle metadata, never a bearer proof or
  request body.
- Make one proof redeemable at most once across concurrency, process restart, and lost responses.
- Bind proof and request coordinates to exact household/member/version, purpose, audience, and
  versioned canonical framing.
- Ensure local plaintext policy execution starts only after durable authority locks and completes in
  the same transaction that stores the encrypted turn.
- Preserve one-shot direct database connections, exact FORCE-RLS catalog attestation, fixed errors,
  cancellation, and no external effects.

**Non-Goals:**

- Activating the pilot or treating cryptographic validity alone as authorization.
- Allowing client/model/Skill input to choose a principal, UUID, grant, policy, or database scope.
- Adding a generic callback that can receive a queryable, secret, provider, network, filesystem, or
  side-effect capability.

## Decisions

### Durable proof state extends the isolated exact catalog

Proof state belongs to the dedicated pilot PostgreSQL database so a two-service future topology can
survive API restart without adding Redis or a second persistence system. The extension remains in
`packages/db/pilot-migrations`; the default application migration runner must not discover it. The
exact installed boundary is four business relations—households, members, login proofs, and
member-private turns—plus `schema_migrations`. All four business relations use `ENABLE` and `FORCE`
RLS. Exact attestation fixes 15 policies and four functions.

Rows contain only the purpose-separated keyed JTI fingerprint and public claim coordinates:
household/member, member version, purpose, loopback audience, issue/not-before/expiry, persistence,
and one consumption timestamp. The bearer proof, raw JTI, signature, signing key, plaintext content,
names, and free-form metadata are forbidden. PostgreSQL `statement_timestamp()` is authoritative for
issuance-window checks and consumption time. Exact constraints, indexes, policies, column grants,
function properties, relation inventory, down guards, and startup attestation are part of the
contract.

Issuance registration is an offline privileged operation. Three externally bootstrapped direct
credentials are distinct: the migrator owns and installs the exact boundary, the issuer can execute
only the issuance function and has no proof-table ACL, and runtime can execute only consumption and
its already reviewed narrow authority/turn surface. Both issuer and runtime are non-owner roles with
no memberships or role escalation attributes. The two proof functions are owner-controlled
`SECURITY DEFINER` functions with fixed `pg_catalog` search paths, exact `session_user` checks, and no
PUBLIC execute grant.

Redemption uses the fixed household then member lock order, revalidates the active exact
member/version, and only then updates the exact pending proof to consumed in the same physical
transaction. A duplicate, expired/not-yet-valid, mismatched, revoked, deleting, or malformed proof
returns no principal. PostgreSQL evidence proves exactly one concurrent winner and durable replay
denial after a new pool/process boundary.

The concrete `palp1` proof codec uses purpose-separated HMAC subkeys for canonical bearer signatures
and JTI fingerprints. Offline issuance returns a bearer only after its public record is durably
registered. The runtime consumer verifies canonical signature, audience, purpose, principal,
member-version, JTI, and time locally, then requires the exact PostgreSQL consumption result. Keys
and transient decoded bytes are cleared on disposal or completion.

### Request IDs are opaque deterministic UUIDv7 coordinates

The concrete deriver uses an independent 32-byte key, canonical binary framing, a fixed version and
purpose, authenticated household/member coordinates, and the decoded 32-byte Idempotency-Key. It
maps HMAC output into a structurally valid UUIDv7 while fixing version and variant bits. Its 48-bit
timestamp field is opaque deterministic material and must not be interpreted as an event time or
used for chronological ordering.

The key is copied on construction, cleared by idempotent disposal, never serialized, and never read
from environment variables by this change. Same principal/key is stable across restarts; spouse or
household changes produce unlinkable coordinates.

### Reply policy executes after authority locks

The repository owns the transaction and lock order. It first locks active household then the exact
active member, then invokes a narrow code-owned local reply policy that receives only bounded text
and cancellation. The policy cannot receive a database/queryable, field key, provider, channel,
filesystem, network, queue, or external-effect handle. Its validated fixed reply is encrypted and
inserted before the same transaction commits.

Replay lookup and conflict decisions occur under the same authority and idempotency locks. Policy
failure, timeout, cancellation, malformed output, encryption failure, or persistence failure rolls
back everything. No independent authority preflight is treated as closing the race.

### Every HTTP operation has one host-owned cancellation scope

Login, submit, and exact pull each receive one fixed 10-second `AbortSignal`. The signal is triggered
by the deadline, request abort, or response/socket close; caller-controlled abort reasons are not
propagated. The route checks it around principal-bound derivation and passes it through proof
redemption and turn persistence/pull. The turn repository checks it between policy, fingerprint,
field-protection, and SQL steps and passes it into the one-shot transaction. Proof connect/query/
COMMIT races destroy the physical connection, including a client that resolves after the abort, so
mid-I/O work cannot later commit behind the response.

This is cooperative cancellation, not a detached `Promise.race` around the local reply policy. An
uncooperative policy must not escape the authority-locked transaction.

### This remains preparation-only

No `index.ts`, socket listener, health route, Compose service, environment activation, secret tmpfs/
bootstrap, or proof delivery mechanism is added. There is no provider, channel, queue, worker,
outbox, external model, or Skill runtime (`0` executable Skill capabilities). The existing preflight
stays false/false/false and all 14 real-data gates stay pending.

The API rejects structural lookalikes for the proof consumer and request-ID deriver, but its session
codec and turn repository are still structural ports; the concrete proof consumer also accepts a
structural PostgreSQL connection provider. Before a listener is reviewed, a composition root must
bind exact session/turn/provider implementations to the reviewed direct credentials and prove that
the route reaches the intended PostgreSQL 17 boundary. A later release change must additionally
prove secret custody, exact DSN/pool composition, real TLS, zero egress, deletion/purge,
backup/restore, consent, retention, and all other real-data gates.

## Risks / Trade-offs

- Extending the exact catalog requires re-reviewing every catalog/ACL/RLS/down/backup/purge
  assumption; a hidden side table is forbidden.
- A symmetric proof MAC lets a compromised runtime forge the cryptographic bearer layer, although
  the separate issuer credential still prevents an unregistered record from redeeming. If that
  boundary is not accepted for the local pilot, a later change must split offline signing and
  runtime verification with an asymmetric scheme before activation.
- Holding authority row locks during local policy evaluation is intentional. The policy must remain
  bounded, local, code-owned, and cooperative; the fixed signal does not make an arbitrary
  uncooperative callback safe.
- Stateless short sessions still have no per-session logout. Durable member authority is rechecked
  for every turn, and activation remains blocked pending the final session lifecycle decision.

## Migration Plan

There is no deployed pilot and no real data. Update the unpublished standalone pilot contract,
recreate only random test databases, and validate both empty teardown and non-empty fail-closed down
behavior. Do not modify or migrate existing synthetic volumes.

## Open Questions

- Whether the eventual offline proof delivery UX uses files, QR transfer, or a one-time local device
  ceremony remains outside this change.
- Whether the release candidate replaces symmetric proof MAC verification with an asymmetric key
  split remains a later security decision.

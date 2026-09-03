## Context

The current local-pilot database has four `FORCE RLS` business tables, direct migrator/issuer/runtime
roles, durable proof consumption, member-private encrypted turns and a sealed runtime bundle. The
synthetic HTTPS shell binds that bundle into the only supported listener and deployment topology.
Its authority checks already lock household before member for proof and turn work, which provides a
stable ordering point for deletion.

The missing invariant is composition-wide immediate stop-use. A successful deletion request must
make every existing session-derived turn operation and every unused login proof unusable before the
HTTP success response. The transition must remain durable when the client disconnects after commit
or the API process restarts. It must not be conflated with erasing ciphertext, expiring backups or
authorizing real data.

## Goals / Non-Goals

**Goals:**

- Add an exact `0002` pilot migration with irreversible stop-use invariants and immutable receipts.
- Expose only one reviewed database mutation through the sealed runtime bundle.
- Add one authenticated, CSRF-protected and idempotent HTTPS deletion route.
- Prove both turn/proof-versus-deletion linearization directions and restart-safe receipt replay.
- Preserve the existing synthetic-only deployment and release-state boundaries.

**Non-Goals:**

- Physical row/object purge, export, backup expiry, restore or retention scheduling.
- A generic governance or deletion workflow for the main application schema.
- Any real-data activation, gate closure, provider/channel/worker capability or new network path.

## Decisions

### `0002` extends the isolated pilot contract and remains offline-only

`packages/db/pilot-migrations/0002_local_pilot_deletion_stop_use.up.sql` is an exact successor to
`0001`. The existing migrator ledger and advisory lock remain the only application mechanism. The
migration validates the complete expected `0001` prefix and the direct role/schema coordinates
before changing the catalog; it refuses an unknown prefix, structural drift, a non-active household,
an already revoked fixed member pair, or pre-existing deletion evidence. Runtime startup requires the
new exact prefix and never performs migration.

The migration adds `local_pilot_deletion_requests` with exactly these durable fields:

- `request_id` UUIDv7 primary key;
- `household_id`, unique so only one stop-use transition can succeed;
- `requested_by_member_id`;
- fixed status `stop_use_committed`;
- positive `stop_use_epoch` and a PostgreSQL timestamp sampled after authority locks as `stopped_at`.

The table has no reason, free text, request body, IP, header, cookie, proof, ciphertext, channel or
client timestamp. The narrow routine performs the receipt, `deleting/1` household and two-member
revocation in one transaction. Transition triggers reject reactivation, epoch rollback/jump and
receipt update/delete. Unused proof rows remain immutable ledger records, but existing issue/consume
routines lock and require the now-inactive household, so none can become authority after the
linearization point. The down migration is not purge: it refuses any receipt, non-active household
or stop-use member revocation and may remove `0002` only from a stop-use-pristine synthetic boundary.
Before any downgrade attestation it joins the existing migration runner's exact
`(namespace, current_schema)` advisory-lock domain, then takes the fixed product-table lock set, so
all supported offline migration and downgrade sessions serialize before catalog inspection. An
owner connection that executes DDL while deliberately bypassing that advisory-lock contract is not
a supported migration path; the offline owner credential must not be shared with such a session.

### One narrow definer routine owns the transition

The migration creates one exact `VOLATILE STRICT PARALLEL UNSAFE SECURITY DEFINER` routine with
`search_path=pg_catalog` and schema-qualified relations. `PUBLIC`, issuer and migrator-session
execution are revoked; only the direct runtime login receives `EXECUTE`. The routine checks that
`current_user` is its fixed owner, `session_user` is the attested direct runtime role, no `SET ROLE`
substitution is active, and all input coordinates have their exact type/shape.

The routine takes only a server-derived UUIDv7 request ID. It derives authenticated household/member
coordinates exclusively from transaction-local context installed by the sealed runtime transaction;
HTTP confirmation is validated before the database capability and is not stored.
For a new request it:

1. locks the household row;
2. locks all members in member-ID order;
3. requires `active/0` and the exact active fixed husband/system-administrator principal;
4. changes the household to `deleting/1` and revokes both active members while increasing each
   version at one server timestamp, which makes all proof issue/consume paths fail their household
   authority recheck;
5. inserts the immutable receipt and returns only its fixed projection.

Proof issuance/consumption and private-turn work retain the same household-then-member lock order.
If they commit first, deletion observes the completed operation and then stops later work. If
deletion commits first, the waiting operation rechecks non-active authority and performs no proof
mutation, PAF2 work or turn SQL. The routine leaves encrypted turns in place because stop-use is not
physical purge.

An exact replay of the same request/household/member returns the same stored receipt without
a second transition, even though the member is now revoked. A different request ID or mismatched
coordinate receives one fixed conflict and never reveals which coordinate differed.

### The runtime bundle exposes a branded deletion capability, not SQL

`LocalPilotRuntimeDatabaseBundle` gains one method equivalent to
`requestHouseholdDeletion(input, signal)`. Construction/startup attestation is extended to the exact
`0002` relation, column, constraint, index, trigger, routine, policy and ACL inventory. The method
uses the existing direct runtime identity and fixed database/schema path; it does not expose a Pool,
client, transaction, query, migration or arbitrary function port.

Every proof, turn and deletion call continues to use the bundle's bounded one-shot connection policy.
After stop-use, proof and turn calls reach PostgreSQL only far enough to revalidate the inactive
household/member rows and then fail closed; they cannot reach proof mutation, PAF2 or turn SQL. The
deletion method alone can return an exact stored receipt. Cancellation, connection loss or shutdown
error-releases and destroys that one-shot connection and returns a fixed persistence failure; the
request is never retried in-process. A later call or replacement process may resolve an uncertain
outcome only by submitting the same server-derived request ID. `dispose()` remains bounded and
idempotent.

### The HTTPS route returns success only after durable stop-use

The only new API is `POST /pilot/v1/household/deletion-requests`. It reuses the exact
TLS/Host/Origin/Fetch
Metadata boundary and requires:

- the strict `__Host-` session cookie for one member of the fixed synthetic household;
- the matching CSRF header;
- one exact raw `Content-Type: application/json`;
- exact body `{ "confirmation": "DELETE_HOUSEHOLD" }` with no extra field;
- the existing canonical idempotency header, transformed by the existing principal-bound request-ID
  deriver rather than stored directly.

The route accepts no reason or user text. It invokes only the same sealed runtime bundle used by
proofs and turns. It returns `201` for a new receipt or `200` for exact replay only after the database
operation has committed and the returned receipt has passed exact validation. The no-store response
contains only `requestId`, fixed status, `stopUseEpoch`, `stoppedAt` and `replayed`; it expires the
session cookie. Body, content-type and CSRF validation fail before the database call. Relationship is
not copied into the signed session: the narrow database routine remains the sole authority for the
fixed husband/system-administrator decision and an unauthorized wife/non-system-admin result maps to
a fixed non-enumerating `403`. Coordinate conflict is a fixed `409`, and database/uncertain failure is
a fixed `503` with no retry inside the request.

After a new commit, proof exchange and all private-turn reads or writes are denied, and only exact
deletion receipt replay remains a business operation. The synthetic readiness endpoint remains a
non-authoritative technical signal with `acceptsFamilyData:false`; it does not indicate household
authority. If the
client disconnects after commit but before receiving the response, retrying the same idempotency key
after restart returns the stored receipt; using a new key does not create a second receipt.

### Concurrency and E2E are part of the checkpoint

Direct PostgreSQL tests use separate physical connections and cover both lock-order outcomes for:

- private-turn insert versus deletion;
- proof issue and proof consumption versus deletion;
- same-request replay versus a concurrent different request;
- request cancellation before commit and connection loss with an uncertain outcome.

API/socket tests cover exact admission, husband-only authorization, CSRF, cookie expiry,
commit-before-success, post-stop-use denial and bounded shutdown. A fresh synthetic E2E applies the
exact `0001+0002` prefix, provisions the fixed pair, performs the existing HTTPS/turn checks, commits
deletion as its final business action, restarts the API, replays the receipt, proves all proof/turn
paths remain stopped, scans database/container/log artifacts, and exactly removes its invocation-owned
containers, networks, volume and bundle.

No E2E assertion may require or simulate physical purge by deleting business rows. E2E cleanup may
destroy only its nonce-bound synthetic volume after the stopped database evidence has been inspected.

### Observability remains body-free and non-authoritative

Application logs and metrics may contain only fixed result/error codes and aggregate counters. They
must not contain request IDs, household/member IDs, cookie/proof values, idempotency values, receipt
timestamps, fixture text or ciphertext. The durable receipt and database audit are the authority;
logs are not deletion evidence. Readiness remains the existing non-authoritative technical response
and always exposes `acceptsFamilyData:false`; it does not expose household deletion state.

### Release state does not change

This checkpoint proves one fixed synthetic household can stop use. It does not prove that the future
real-data composition covers every session, context, queue, provider, outbound, object store, purge
or backup path. Consequently exact E2E success and independent P0/P1 review still leave all 14
real-data gates pending, including `deletion_stop_use`. Preflight remains
`ready=false`, `runnable=false`, `acceptsFamilyData=false`.

## Component Boundaries and Message Flow

```text
TLS ingress
  -> exact Fastify deletion admission
  -> signed session + CSRF + principal-bound request ID
  -> LocalPilotRuntimeDatabaseBundle.requestHouseholdDeletion
  -> exact runtime connection
  -> narrow SECURITY DEFINER routine
  -> household/member/proof transition + immutable receipt (one PostgreSQL transaction)
  -> validated receipt projection + expired session cookie
```

The ingress remains an opaque, secret-free TCP relay. No deletion state or identity is added to it.
The issuer remains offline and cannot call the runtime routine. No provider abstraction, queue,
event or asynchronous worker is introduced.

## Security and Privacy

- Only a direct attested runtime login may execute the routine; direct table mutation remains denied.
- Request coordinates come from authenticated server state and the existing HMAC request-ID deriver.
- Fixed lock order and post-lock authority revalidation prevent a turn/proof operation from crossing
  the commit boundary.
- Receipt minimization and immutable database checks avoid storing user text or arbitrary metadata.
- RLS, exact ACLs, startup attestation, image policy, TLS and the three-network boundary remain
  defense in depth; none is replaced by the definer function.

## Failure Handling

- Validation failure performs no database call or mutation. Relationship authorization is evaluated
  inside the narrow routine and an authorization failure performs no database mutation.
- Any database invariant mismatch rolls back the entire transition and returns a fixed error.
- A known pre-commit cancellation rolls back; an uncertain connection outcome destroys the one-shot
  connection, returns a fixed failure and requires same-ID replay to resolve durable state.
- Receipt/body mismatch, catalog drift or unexpected post-stop-use access fails the E2E and blocks
  the checkpoint from being recorded.

## Deployment and Migration Strategy

There is no runtime rollout over family data. An offline migrator applies `0002` to an exact synthetic
pilot database, records its checksum, re-attests the whole catalog, and exits before API startup.
Supported startup rejects a stale prefix. The fresh E2E uses a new synthetic volume. Existing
evidence for a `0001` volume is not silently upgraded or relabelled by `up`.

Rollback is schema rollback only for a pristine boundary and never a purge path. Once a deletion
receipt exists, downgrade is refused and the synthetic evidence must be retained or destroyed only
through the existing exact E2E recovery contract.

## Alternatives Considered

- **Application-side multi-statement transaction:** rejected because a generic runtime transaction
  port would widen authority and make exact ACL/lock semantics harder to attest.
- **Only set household status to `deleting`:** rejected because member self access and unused proofs
  could remain live until separate updates.
- **Delete rows immediately:** rejected because stop-use and physical purge are separate gates and a
  partial destructive failure is harder to recover or audit.
- **Asynchronous deletion event:** rejected because success must not precede authority revocation and
  the candidate intentionally has no queue/worker.
- **Automatically retry uncertain routine outcomes:** rejected because it can conceal transport
  ambiguity; explicit same-ID replay against the immutable receipt is safer.

## Risks / Trade-offs

- `SECURITY DEFINER` is privileged. Exact owner/session checks, fixed search path, schema-qualified
  SQL, no dynamic input, minimal `EXECUTE` ACL and catalog attestation are mandatory.
- The single-household database fence is not a reusable multi-household production deletion
  architecture.
- Encrypted turns remain physically present. Operators may mistake stopped access for erasure unless
  runbooks and evidence keep physical purge/backup gates visibly pending.
- Client disconnect after commit is inherently response-uncertain. Durable request identity and
  replay resolve state without pretending the first response was delivered.
- The fixed husband-only authorization is a synthetic checkpoint; future family consent and product
  deletion policy may require a different reviewed workflow.

## Open Questions

- What approved retention deadline, purge workflow and backup rotation will follow stop-use in the
  future real-text profile?
- Should a future real-data workflow require a second-family-member confirmation before stop-use,
  while still preserving an immediate emergency lock path?

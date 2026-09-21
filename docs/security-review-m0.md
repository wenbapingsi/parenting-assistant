# M0 security review with P1.3/P1.4/P1.5, durable generation, OpenAI synthetic-smoke, and local real-text pilot addenda

- Review date: 2026-08-31
- Scope: synthetic mock-text vertical slice and loopback-only in-memory walkthrough, explicit P1.1 durable loop/P1.2 PostgreSQL-Redis recovery components, the P1.3/P1.4 development-only full-process acceptance composition, the P1.5 retained local-only development stack, the uncomposed fixed-fixture durable-generation boundary, the isolated one-request OpenAI fixed-synthetic cloud-smoke profile, and the non-runnable local real-text pilot preflight, isolated five-business-table durable-auth/stop-use contract, offline spouse provisioner, exact unlistened authentication/private-turn/deletion checkpoint, and its fixed-public-fixture three-service/three-network synthetic HTTPS/Compose candidate
- Production status: blocked

## Resolved findings

The following findings were reproduced before the fix and now have regression coverage:

- Common no-breathing and large medication-ingestion phrases route to emergency.
- Urgent action remains first when the same message also asks for a diagnosis, prescription change, or personalized dose.
- Unrelated negation can no longer bypass diagnosis, dose, or prescription post-validation.
- Outbound delivery is disabled by default; the channel environment is mandatory and a mock adapter is rejected in production.
- A provider not approved for family-sensitive data is never called and receives no prompt or context.
- Generated model decisions are advisory-only and cannot inject record, plan, reminder, or review writes.
- The new generation scheduler and handler independently require the same code-reviewed public
  synthetic fixture. A synthetic household or Mock channel alone is not accepted as provenance for
  arbitrary text.
- The OpenAI Responses candidate is pinned in code to `gpt-5.4-mini-2026-03-17`, accepts only the
  synthetic classification, uses strict structured output with `store: false` and no tools/streaming,
  and exposes only allowlisted metadata and sanitized failures.
- A schema-valid generated answer is still untrusted: the rendered text must pass local
  `evaluateSafety` with health answers disabled and the post-generation validator before it can be
  committed; rejection produces the fixed fallback and no model-proposed mutation or citation.
- Authorization is rechecked after model work and before delivery; revocation prevents household writes and content delivery.
- Member/couple/emotion prose is not carved into a household record. Auto-applied records require an explicit child-only observation.
- Oversized text/identity fields are rejected before persistence, malformed JSON returns a stable client error, and production API readiness requires an allowed webhook composition.
- Log allowlist values are constrained to machine tokens so third-party error fields cannot smuggle message text.
- The first migration requires application-generated UUIDv7 and uses composite foreign keys to reject cross-household references.
- Channel events, capabilities, send results, and ID-only queue/outbox payloads now share one parsed contracts source; mock ingress rejects malformed, oversized, future/past replay, and conflicting input before persistence.
- The PostgreSQL transactional-outbox migration/repository adds household/queue scope, canonical idempotency fingerprints, lease fencing, bounded retries, dead/permanent terminal states, and idempotent consumer receipts without placing payload content in queue jobs or failure summaries.
- Household initialization, caregiver invitations, identity binding, single-use login handoffs, short management sessions, CSRF, and revocation have an in-memory/API acceptance slice. Tokens are returned only at creation and stored as hashes; actor household/member identity is derived server-side rather than accepted from request bodies.
- Aliyun NLS/OCR candidate adapters fail closed before token/HTTP/SDK access for unapproved family-sensitive data and use bounded payloads, abortable timeouts, strict output schemas, sanitized errors, and allowlisted metadata. Their tests use injected transports/clients only.
- Migration `0003` and `PgHouseholdGovernanceRepository` persist initialization, invitations, protected identity bindings, handoffs, sessions, revocation, and minimal audits. External locators use context-bound field protection plus keyed fingerprints; authorization reads lock rows to linearize credential consumption and revocation.
- Migration `0004` and `PgTextWebhookIngress` persist bound callback receipt/message/inbound/outbox writes in one transaction. An unbound identity receives no household/member projection: only a callback receipt and encrypted onboarding outbound ledger are written.
- Migrations `0005`/`0006` add publish-uncertain/published-but-unconsumed reconciliation and PostgreSQL-authoritative consumer failure/repair state. BullMQ jobs remain ID-only, use the outbox ID as `jobId`, and retain only fixed failure categories.
- The worker package defaults to the transactional conversation consumer boundary. It grants a processor only validated IDs, one PostgreSQL transaction, and an `AbortSignal`; the legacy class that performs direct delivery is available only through an explicit legacy subpath.
- Production API webhook and governance requests now pass static configuration, declared durability, and bounded/single-flight runtime probes before business services. Governance requires PostgreSQL durability and returns a fixed 503 before identity verification or service execution when database/field protection is unavailable.
- API webhook/readiness probes only PostgreSQL and field protection; it neither connects to nor waits for Redis. PostgreSQL remains the authoritative acceptance boundary, while Redis publication and consumption stay in the worker path.
- Migration `0007` persists the authenticated adapter ID/version, recipient membership/binding versions, encrypted delivery targets, keyed business/content fingerprints, stable outbox IDs, random lease fencing, delivery attempts, and explicit `blocked`/`send_uncertain` outcomes. It refuses non-empty message boundaries instead of inventing upgrade data.
- `PgDeterministicReplyWriter` writes the response message, outbound ledger and delivery outbox in the same transaction as the consumption receipt. The processor performs only local deterministic safety/fallback work and has no provider or channel capability.
- The independent authorized sender derives its route and recipient from PostgreSQL, locks in the order outbox → membership → binding → outbound, rechecks active versions before decrypting, requires an exact allowlisted adapter/account/version plus idempotent-send/window capability, and treats throw/abort/invalid result as outcome-unknown rather than blindly retrying.
- Expired `leased` work can be retried, while expired `sending` work becomes `send_uncertain`. Failure metadata accepts only fixed code/summary pairs and rejects provider-specific text until a dedicated allowlist exists.
- The unbound onboarding dispatcher can claim only service-only fixed-template rows. It exposes no household/member/body field, rechecks whether the identity became bound before starting a send, and uses the same route, capability, fencing and uncertain-result rules.
- Migration `0008` adds bounded service-role indexes and an explicit publisher/reconciliation lease purpose, so recovery workers can claim across households with PostgreSQL server time and `SKIP LOCKED` without enumerating household data in application memory.
- BullMQ retained jobs are classified as `waiting`, `delayed`, `active`, `completed`, or `failed`; `unknown` fails closed. A retained failed job is a durable terminal consumption outcome, not a successful duplicate, and its immutable attempt budget is preserved.
- Queue receipt-gap repair is a fenced three-phase saga: commit a minimal PostgreSQL intent, inspect or mutate only the exact canonical Redis job, then finalize the observation in PostgreSQL. Existing consumer failures select `terminalize`; they cannot be revived after Redis data loss or a deployment retry-policy change.
- PostgreSQL transactions accept an `AbortSignal`; aborting an active query removes the connection and releases transaction-scoped locks, while entry into COMMIT remains the linearization point. Delivery timing reserves bounded transport and database finalization time inside the Bull lock and PostgreSQL lease.
- Queue receipt repair does not alter outbound `send_uncertain`. Timeout, abort, invalid adapter result, late ignored result, acknowledgement gap, or expired `sending` lease remains unknown and cannot trigger an automatic resend.
- The M0 browser walkthrough requires an explicit typed local-demo flag, rejects production and non-Mock/high-risk configurations before composition, binds only to `127.0.0.1`, serves no external assets, and keeps request logging off. Its fixed synthetic state is process-local and reset/restart clears it.

## Local real-text pilot preflight security boundary

- The code-owned manifest freezes the future target to one household, husband and wife, text-only
  local authenticated pull, and zero official-channel, external-outbound, provider, media, web,
  proactive, or ordinary-health capability.
- The current manifest has no entrypoint and always says `runnable: false` and
  `acceptsFamilyData: false`. The evaluator always says `ready: false`; gate statuses cannot be
  supplied from environment values.
- `PA_LOCAL_REAL_TEXT_PILOT` is deliberately an anti-activation marker. It defaults false, lowers
  application readiness when true, and cannot be combined with the demo, retained local,
  persistent-synthetic, or OpenAI synthetic-smoke profile.
- The CLI path loads only typed configuration and the fixed evaluator. It has no database, channel,
  testkit, HTTP/network, listener, or filesystem-write capability, and other local-ops capabilities
  are lazy-loaded only for their own commands.
- The output contains only code-owned identifiers, booleans, and fixed error codes. Tests prove that
  configured secrets, passwords, and dependency hosts are absent.
- All 14 release gates remain pending. Zero configured providers does not close
  `provider_data_handling`; a future review must attest the exact zero-provider scope and prove there
  is no direct or indirect provider/egress path.
- The pilot database DDL is deliberately outside the default application migration directory. Its
  exact ordered `0001` + `0002` + `0003` history creates exactly six business relations plus its
  migration ledger, is not discoverable by the
  ordinary runner, and cannot switch the existing `0010`/`0011` application policy inventory into
  enforcement.
- The DDL validates a dedicated empty schema, not physical database/volume separation. Future
  composition must reject the current `parenting` database/volume. A one-shot migrator must set its
  coordinate GUCs and exact `search_path` on the same owner session before lock/ledger work; pooled
  `SET` followed by a runner-owned connection is not a safe bootstrap. Issuer/runtime need distinct
  secrets plus startup identity, ACL, and search-path verification.
- Installation uses four role-separated, externally bootstrapped direct `LOGIN` credentials. The
  migrator owns/installs the database boundary; issuer/runtime/maintenance are non-owner identities with no
  membership, superuser, `BYPASSRLS`, inherited-role, create, temporary-table, replication,
  ownership, or explicit `pg_parameter_acl` authority. All six business tables have `ENABLE` and
  `FORCE` RLS, and exact attestation fixes 35 policies and nine routines.
- The issuer has no table ACL and only executes the issue function. Runtime has no proof/receipt-table
  ACL and only executes consume and stop-use plus the narrow household/member lock and member-private turn surface.
  Both owner-controlled proof functions are `SECURITY DEFINER`, fix `search_path=pg_catalog`, verify
  exact `session_user`, lock household then active exact member/version, and rely on PostgreSQL
  `statement_timestamp()` for issuance and consumption decisions. PUBLIC has no execute/table grant.
- Proof persistence contains only a purpose-separated keyed JTI fingerprint plus public claims:
  household/member, member version, fixed purpose/loopback audience, issue/not-before/expiry,
  persisted and consumed times. Bearer, raw JTI, signature, signing key, text, names, and free-form
  metadata are prohibited. Non-empty down fails with `55000`; empty down preserves all four roles.
- `withPrincipalTransaction` only carries caller-supplied household/member GUC values within one
  transaction. The GUCs can be asserted by a caller and are neither proof of identity nor permission.
  The uncomposed API now derives the principal from concrete proof redemption, while its repository
  still locks/revalidates both authority rows. A runnable surface must prove those exact objects and
  credentials are bound rather than substituted structurally.
- The fixed-synthetic contract now includes an owner-controlled, runtime-only stop-use function and
  immutable body-free receipt. PostgreSQL authorizes only the husband from the exact spouse
  relationship, then atomically advances the household to `deleting/1` and revokes both members.
  Unused proofs, old sessions, and prior turn reads/writes are fenced; same-request replay is durable.
  The offline-only `0003` maintenance routine now deletes fixed-fixture proof/turn rows, reaches
  `deleted/1`, and preserves exact deletion/purge tombstones behind an external authenticated
  watermark. Its credential is recovery-only; the ordinary serving image excludes every
  `offline-*` API module, pilot migration asset, and destructive purge client. Its serving-specific
  DB manifest exposes only the root export, so purge-subpath resolution/import fails; the repository
  manifest retains that subpath for offline recovery source. Shared DB helpers remain present but
  have no migrator/issuer/maintenance credential or wiring.
  This remains a narrow implementation checkpoint: there is no deployed real-data secret custody,
  approved durable isolated runtime database/volume, receipt-bound quarantine restore/promotion,
  production physical purge, backup expiry/restore, consent, export, or composition-wide stop-use
  proof. A follow-on offline primitive uses real random-password migrator/issuer/runtime `LOGIN`s, exact catalog
  attestation and one-shot connections to create only an empty-boundary `1/2/0` spouse authority
  root. It is not an application provisioner/entrypoint.
- `PgLocalPilotTurnRepository` performs active household `FOR SHARE`, then active self-member
  `FOR SHARE`, before any plaintext work. It invokes only a frozen code-owned local reply policy with
  ordinary health answers disabled, then derives principal-scoped fingerprints and protects the
  request/authoritative reply with PAF2 AAD in the same transaction. Replay returns the stored reply;
  policy failure, abort, crypto failure, or SQL failure rolls back. Unit/live negatives prove zero
  policy/crypto/turn SQL when delete/revoke linearizes first and serialization when processing locks
  first.
- The exact reader accepts seven app-owned POSIX files, including an independent request-ID key
  distinct from proof/session/PAF2 material. The synthetic bootstrap now feeds it from a stable
  all-file snapshot: target-daemon `/run/secrets` is exact root `0:0/0755`, while all seven source
  files are app `10001:10001/0400`, `nlink=1`, readable, read-only binds. Bootstrap rechecks every
  inode/metadata across the batch, creates exclusive/no-follow tmpfs copies, and removes those copies
  before listen. Source binds remain readable until container destruction. Config passes 68/68 and
  the daemon mount audit passes; neither is portable Docker-secret, managed KMS/rotation, or full
  field-coverage evidence.
- The network-none offline initializer pins the exact ordered `0001` + `0002` + `0003` migration
  filenames and checksums in its marker. It refuses an older prefix, checksum/order drift, or
  unrecorded schema state instead of upgrading or adopting an existing volume.
- `apps/pilot-api` now has an exact concrete `palp1` HMAC proof codec/DB consumer and exact concrete
  HMAC request-ID deriver. Offline issuance withholds the bearer until registration; runtime verifies
  canonical version/audience/purpose/principal/member-version/JTI/time before exact PostgreSQL
  consumption. The request coordinate binds household/member plus canonical 32-byte client key;
  HTTP negatives prove spouse same-key separation. Owned keys and transient buffers are cleared.
- Every login/submit/exact-pull operation has a host-owned 10-second deadline and also cancels on
  request abort or response/socket close. The signal reaches proof redemption and turn store/pull,
  with checks around HMAC derivation and every policy/crypto/SQL step. Proof cancellation during
  connect/query/COMMIT destroys the physical client, including a late connect result. The policy is
  cooperative and cannot escape its authority transaction through a detached race.
- The sealed runtime DB bundle validates canonical URL username/host/explicit-port/database against
  separate coordinates, fixes bounded pool/session settings and `ssl:false` against environment
  defaults, re-attests direct runtime identity/catalog/path/ACLs, and destroys every checkout
  one-shot. It exposes neither Pool/connect/transaction/migration nor generic query authority. The
  exact root brands session/proof/request/policy/protector components and requires proof, turns, and
  deletion from that same bundle; cross-bundle and structural substitutions fail before route use.
- The PostgreSQL 17 live matrix passes 20/20 across seven files with zero skips, including the exact
  synthetic route-to-PG composition. The first route run exposed a secure-getter-to-plain bridge,
  which was removed before the 2/2 rerun. That exact-unlistened root still creates only an internal
  unbound Fastify server object for injection. A separate parameterless synthetic root now supplies
  code-owned coordinates, TLS 1.3, a listener and Compose for one fixed public corpus only;
  `pilot-api` passes 55 tests with one expected PG-live skip across 11 files. It adds no provider/
  channel/queue/worker/outbox/model or executable Skill runtime (`0`).
- The fixed HTTPS route exposes `POST /pilot/v1/household/deletion-requests` with exact confirmation,
  CSRF, session, and idempotency boundaries. It accepts no caller-supplied actor role; PostgreSQL is
  authoritative. Successful response clears the session cookie and returns only the immutable
  minimal receipt; same-ID replay remains durable across API restart.
- The current Docker stack, synthetic tests, a successful preflight exit, and this isolated deletion
  checkpoint are not real-data approval. On 2026-09-01, the enhanced fresh Docker E2E printed
  `LOCAL_PILOT_E2E_OK` after final-action deletion, exact API restart, same-ID durable replay,
  old-authority denial, disclosure scans, and exact cleanup. Composition-wide stop-use, physical
  purge, backup/restore, consent, export, and retention approval remain separate gates. All 14 gates
  remain pending and preflight remains `ready: false`, `runnable: false`, and
  `acceptsFamilyData: false`.

This control plane reduces accidental enablement risk but does not lower the security bar. No real
family data may be entered until a later OpenSpec change binds independently reviewed evidence for
every gate. See the [pilot preflight runbook](runbooks/real-data-pilot-preflight.md).

The 2026-08-28 follow-up independent review found P0=0 and P1=0 for the exact-unlistened preparation
slice after fixing partial-HKDF cleanup, disposed-DSN reachability and the secure-getter bridge. Its
former no-entrypoint limit is superseded only for the fixed public synthetic shell described below;
the conclusion never authorized real family data.

## Synthetic-only HTTPS shell security addendum

- `local-pilot-synthetic-https-v1` fixes its loopback audience, listener, database/schema/role
  coordinates, two principal IDs and sole reviewed corpus in code. It has no environment/request/
  volume-label authority override. The real preflight remains `ready: false`, `runnable: false`, and
  `acceptsFamilyData: false`.
- Fastify receives and parses bounded request bytes before semantic admission. A non-fixture body or
  non-exact JSON content type is then rejected before session authentication, request-ID derivation,
  reply policy, field protection or PostgreSQL. Documentation must not claim the process never
  received rejected bytes.
- TLS is fixed to 1.3 and validates current lifetime, sole IP SAN `127.0.0.1`, server-auth EKU,
  key/signature policy and no tickets. Exact Host/Origin/Fetch Metadata, Secure `__Host-` cookie,
  CSRF, idempotency and no-store controls remain. Validly signed legacy sessions are rechecked for
  one of the two fixed principals on every authenticated route.
- POST replay and GET pull verify the stored request/reply equal the fixed public corpus and fixed
  local-unavailable reply before returning plaintext. Contamination produces a fixed redacted
  failure. `forceCloseConnections`, operation abort propagation and an 8-second shutdown deadline
  reject new work and leave reserve inside the API container's 15-second grace period.
- The deletion POST is limited to the same two fixed principals and has no free-form body. The
  husband-only database transaction writes a body-free receipt, moves the household to
  `deleting/1`, and revokes both members. Unused proofs and old sessions/turns then fail authority
  checks. Same-ID replay reads only the durable receipt; conflicting IDs cannot create a second
  transition.
- The minimal runtime image is pinned, non-root/read-only and limited to production JavaScript plus
  the exact dependency closure. A separate pinned, non-root/read-only ingress image contains only the
  fixed TCP relay and no secrets. Independent build/image proofs bind both image IDs at launch; the
  runtime proof excludes tests/live harnesses, provider/channel/worker/queue/Redis/OCR/cloud SDK and
  `pg-cloudflare`. PostgreSQL binds a reviewed HBA that admits only the runtime role from the API IP;
  issuer/migrator passwords are absent and negative login probes exist.
- The reviewed Docker 29.7.2 mount contract is root directory `0:0/0755`, seven app
  `10001:10001/0400`, `nlink=1`, readable, `Type=bind`/`RW=false` files. It is deliberately not
  portable across Docker implementations. App tmpfs copies are removed before listen, but source
  binds remain readable for the container lifetime; native TLS/JavaScript DSN are not in-place
  zeroization or atomic-rotation claims.
- The exact Compose topology has three services and three networks: PostgreSQL only on `data`, API
  only on `data+app` with no host port, and the secret-free ingress only on `app+frontend` with the
  sole `127.0.0.1:3443` publication. On Docker Desktop this loopback publication prevents LAN
  exposure but remains reachable through the host gateway from another same-host bridge container.
  That reachable path stops at the ingress and remains behind TLS 1.3 and fixed authentication/
  admission (fixed 401 when unauthenticated); direct API and PostgreSQL addresses remain unreachable
  from the foreign bridge.
- Independent review of the frozen HTTPS/secret code found no open P0/P1 after fixing multi-file
  snapshot, partial-copy cleanup, fixed-principal legacy-session handling, contaminated-output
  checks, HBA, shutdown, runtime-image test artifacts, `pg-cloudflare`, and the target-daemon secret
  metadata mismatch. Config 68/68, `pilot-api` 55 plus one expected PG-live skip, real TLS socket,
  infra static 26/26, secret-mount audit, and independent runtime/ingress image policies are green.
  The runtime full-`/workspace` policy reports 74 external transitive packages, 5 direct dependencies,
  5 internal workspaces and 1,960 regular files; `artifactPaths`, `nonruntimeSuffixes`,
  `childProcessArtifactPaths` and `childProcessAny` are all 0.
- On 2026-08-31, before the deletion enhancement, the reviewed host completed a fresh synthetic-only E2E covering bootstrap,
  three-service HTTPS→PostgreSQL, TLS/auth replay, DNS/IPv4/IPv6/metadata/LAN/host-gateway boundaries,
  RLS/ciphertext, image/container/database/log scanning and identity-bound cleanup. It printed
  `LOCAL_PILOT_E2E_OK` and removed its three containers, three networks, synthetic volume and bundle.
  On 2026-09-01, the enhanced fresh run also printed `LOCAL_PILOT_E2E_OK` after final-action
  deletion, exact API-container restart, same-ID durable receipt replay, old session/proof/turn
  denial, receipt/database/log/container canary scans, and exact cleanup of its three containers,
  three networks, volume, bundle, and dedicated temporary directory. Both are fixed-public-fixture
  synthetic evidence only. Source mounts remain readable; physical purge, backup expiry/restore,
  consent, export, retention, safety, and full logging review are absent. All 14 real-data gates
  remain pending and preflight stays false/false/false.

## P1.3/P1.4 safeguards implemented; live evidence pending

- The persistent-synthetic entrypoints are separate from the default API/worker. They require an explicit development-only flag and reject production, `PA_LOCAL_DEMO`, non-Mock providers/channel, provider approval flags, external provider/object-storage credentials, real outbound and every high-risk feature before normal composition.
- Persistent-synthetic dependency configuration accepts only literal `127.0.0.1` URLs with explicit ports. API, worker and sink listeners are fixed to loopback, Host/route checks are exact, redirects are disabled, and the sink accepts only a private generated bearer capability. The API creates/probes no Redis resource; only the worker owns the Redis/BullMQ dependency.
- The harness creates a random schema and queue namespace, runs migrations before starting applications, seeds exactly one fixed synthetic household, and writes a context-bound encrypted marker canary. API/worker reject a missing/wrong marker, a foreign household or a key that cannot reveal the canary; app startup never runs migrations.
- Migration `0009` and the PostgreSQL recorder aggregate only trusted channel/adapter, the allowlisted reason `INVALID_SIGNATURE`/`REPLAY_WINDOW_EXCEEDED`/`INBOUND_EVENT_CONFLICT`, database timestamps and a count into one service-only row per minute. The recorder port has no body, header, identity, IP, signature, nonce, external ID or free-text field.
- The real HTTP path rejects invalid/expired signatures before business writes, commits their body-free security aggregate in a separate short transaction before returning 401, and similarly records same-ID/different-content conflicts before 409. Recorder failure or a 1-second timeout returns a fixed 503; an exact duplicate returns the original event with 202 and creates no security event.
- A paused worker makes persist-before-ack observable. The harness then independently `SIGKILL`s API/worker while keeping the sink alive, restarts both services, and expects one recovered reply and one business delivery.
- A separate API-only scenario starts no worker, performs 5 warmups and 25 sequential unique callbacks, measures through the parsed 202 response with a monotonic clock, and applies nearest-rank p95 < 1000 ms. It requires every callback receipt/message/event/outbox to commit, every conversation outbox to remain pending, and sink attempts/business effects to remain zero.
- The sink can record an accepted effect and withhold its acknowledgement. Bounded transport/finalization timing must persist `send_uncertain`; a second worker `SIGKILL`/restart must not increase sink attempts or business effects.
- Child stdout/stderr is bounded and scanned for database/Redis URLs and hosts, passwords, field/channel/sink secrets, service URLs, synthetic account/external-user IDs and all scenario bodies. Cleanup is limited to the exact random queues and schema; broad Redis/database deletion is not part of the harness.

These controls have code, focused unit coverage, and a complete local Docker PostgreSQL/Redis run on
2026-08-24: all four `persistent-synthetic-service.live.test.ts` scenarios executed within a
81-file/854-test gate with 0 skips. The branch still lacks a corresponding recorded CI run, so this is
local acceptance evidence rather than production evidence or final task acceptance.

## P1.5 retained-local safeguards implemented; container evidence pending

- `PA_LOCAL_DURABLE` is a separate development-only gate. Host mode accepts only literal loopback
  dependencies; Compose mode accepts only fixed internal service names. API, worker, PostgreSQL,
  Redis and Mock channel remain exclusively on an internal network without a default gateway. A
  credential-free, fixed-destination TCP gateway alone joins ingress and publishes every port on
  `127.0.0.1`. It rejects production, external credentials/providers,
  official/real outbound, high-risk flags and both other synthetic profiles before creating resources.
- Forward migrations use a session advisory lock, contiguous filename/checksum ledger and atomic
  migration-plus-ledger commit. The command exposes only status/up; no reset, down, volume deletion or
  broad cleanup is provided.
- The idempotent seed creates one fixed synthetic family only on an empty foundation. Re-entry verifies
  the marker, context-bound canary, field key, parents, child and both bindings; unknown data, drift,
  another household or another key fails closed.
- API, worker and Mock channel are independently composed. Queue routes and namespace are fixed in
  code, queue payloads remain ID-only, and the channel stores only counters and SHA-256 body digests
  behind separate send/operator capabilities. Startup and shutdown tests cover listener-bind races.
- The Mock-channel ledger is process-memory only. The local restart command deliberately restarts
  API/worker but not the channel; a full down/up clears remote-Mock idempotency state. The Compose CI
  smokes drain before worker restart, so it is not crash/pending-job recovery evidence.
- The image pins Node 24, runs as a non-root user, and the fixed smoke accepts no arbitrary text. It
  requires one delivery, exact callback replay deduplication and no second business effect.

The current Docker host has brought the complete stack to healthy state and passed the fixed smoke,
an API/worker restart, and a second host smoke. The new Compose CI job still has no recorded
first-green/0-skip result. This is local synthetic execution evidence, not production, backup/restore,
pending-job crash recovery, or real-channel evidence; task 2.10 remains open.

## First-stage production-hardening foundations implemented; release remains blocked

- `NodeAes256GcmKeyringFieldProtector` writes `PAF2` envelopes with an authenticated key ID, selects
  exactly that key for decryption, and fails closed for unknown/removed IDs or context/header
  substitution. Reading key-ID-less `PAF1` requires one explicitly selected legacy key. Fingerprints
  use exactly one separately named stable key; there is no legacy fingerprint lookup.
- Production static readiness requires a strictly parsed `FIELD_ENCRYPTION_KEYRING`, rejects the
  legacy single key as sufficient production configuration, and rejects ambiguous legacy-plus-keyring
  configuration. This is a configuration gate; the default production composition does not yet wire
  managed key custody or prove runtime key availability.
- `withHouseholdTransaction` validates a canonical UUIDv7 household, begins a transaction, and sets
  transaction-local `app.household_id` before caller SQL. Focused tests cover statement order,
  commit/rollback cleanup, cancellation, and reused-connection scope clearing.
- `withPrincipalTransaction` similarly validates and propagates a household/member pair before caller
  SQL, then clears both transaction-local settings on commit/rollback. It is context propagation only;
  the values are not authentication or authorization and no default composition uses it.
- `assertDatabaseRuntimeRoleBaseline` accepts only the fixed runtime duties `tenant_runtime`,
  `ingress_runtime`, `worker_runtime`, `security_recorder`, and `operator`. It fails closed when the
  active/reachable PostgreSQL identity is privileged, owns application schema/tables, can create in
  the schema, or catalog/configuration results are malformed.
- Expand migration `0010` validates both historical message/member foreign keys and installs one
  canonical null-default-deny household helper plus 30 command/duty policies over all 25 application
  tables. Its downgrade refuses to remove the policy foundation if any covered table has row security
  active. The migration does not enable/force RLS, create roles, or grant privileges.
- Household-known outbox consumption/failure and bound reply/delivery paths now require the scoped
  transaction port. Governance and bound ingress reserve/set a single household scope and re-read
  authority after their minimal locator step; concurrent attempts to bind one governance transaction
  to different households fail before a second scope SQL is issued.

These are prerequisites only. The `0010` policies are inactive: no table has been switched to
`ENABLE/FORCE ROW LEVEL SECURITY`. No table/function grant, external role bootstrap, role-separated
runtime pool, minimum-projection service locator/procedure, or repository-wide migration exists.
Before enforcement, broad `FOR ALL` policy surfaces must be reconciled with the UPDATE privilege
needed by `SELECT ... FOR UPDATE`; direct mutation must remain denied through command-specific policy
or a narrow lock procedure. `SECURITY DEFINER` ownership under FORCE RLS must be explicitly modeled
and tested, not assumed to bypass policies.
The generic live checkpoint still proves only one canonical direct-tenant table. Separately, the
standalone local-pilot DDL now defines the exact six-business-table `FORCE RLS`/ACL minimum with 35
policies, nine routines, and migrator/issuer/runtime/maintenance direct-role separation. Concrete proof
issue/redemption, principal-bound request derivation, authority-atomic local reply processing,
husband-authorized atomic spouse stop-use, and fixed operation cancellation sit beside the offline
spouse provisioner and strict preparation-only seven-file secret reader. The prior direct-PG17
matrix passed 20/20; the added `0003` PostgreSQL 17 purge/down matrix passes 5/5. The historical package
counts were config 59/59 and `pilot-api` 46 plus one expected live skip. The fixed-fixture shell adds
an index/listener, exact three-service/three-network Compose, target-daemon secret mount evidence and
the synthetic deletion HTTPS path. Its pre-deletion fresh E2E passed with exact cleanup. On
2026-09-01, the enhanced restart/replay/canary E2E also passed fresh Docker with final-action
deletion, exact API replacement, old-authority denial, same-ID durable replay, disclosure scans, and
exact cleanup. Neither checkpoint makes application-wide policies active or closes real-data
gates. The offline purge source additionally carries an external HMAC watermark, same-receipt crash
orchestration, strict AEAD archive publication/verification, a five-root binding over the
source/archive/archive-key/watermark/quarantine identities, filesystem cold-backup and quarantine
restore cores, and a network-none/no-listener recovery image. The recovery bridge remains
intentionally fail-closed; no supported Docker runner, real PostgreSQL socket/volume-bound replay,
promotion, destructive E2E, or production backup-expiry evidence exists, so these components cannot
be reported as production physical purge or backup/restore evidence.
The `0002` down path joins the migration runner's exact advisory-lock domain before identity/catalog
attestation and the fixed five-table lock set. This serializes every supported offline migrator;
schema-owner DDL that deliberately bypasses that contract remains unsupported, so the offline owner
credential must not be shared with a concurrent session.
Managed KMS/secret custody, auditable bulk re-encryption and old-key removal, coordinated fingerprint
migration, and complete critical-health-field protection are also absent. Real family data therefore
remains prohibited.

## Synthetic durable-generation safeguards implemented; no default live composition

- Migration `0011` adds household-scoped generation run, attempt, and payload-free source-manifest
  tables. Minimum request and successful response bodies use context-bound field protection; attempt
  rows allow only pinned provider/model/region/retention metrics and fixed error codes, not prompts,
  responses, exception text, or free-text errors.
- A scheduling transaction writes the generation run and ID-only outbox event atomically. The worker
  resolves the authoritative run from PostgreSQL, validates household/event/run/source coordinates,
  snapshots membership and binding authority, and obtains a random lease fence before any provider
  operation. Redis never carries request text.
- The external call is outside PostgreSQL transactions. Success or fixed fallback writes the outbound
  reply, generation terminal state, and consumer receipt in one household-scoped transaction. A
  provider result whose effect is unknown records `call_uncertain`; an expired `calling` lease is
  recovered to the same state and receives only the fixed fallback, never another blind call.
- Provider selection is not caller-approved. The handler requires the adapter descriptor, selection,
  model/model-version, `openai-default` region label, `provider_default` retention label, and
  synthetic approval-policy ID to match the code-owned constants exactly. Those labels are an
  internal attestation, not evidence that an endpoint, data-residency region, or retention contract is
  approved.
- Both the scheduler and handler accept exactly the fixed public synthetic advisory text. The request
  is checked locally for the non-health consultation route before the call. The structured answer can
  contain only advisory fields; it is rendered, reclassified by the local safety control plane with
  ordinary health answers disabled, and passed through the post-generation validator before commit.
- The generation timing invariant reserves finalization time inside the handler, Bull lock, and
  PostgreSQL lease. Request/response size bounds, AbortSignal propagation, late-response body
  cancellation, strict schema parsing, and fixed error categories have injected-test coverage.
- `0011` installs three duty-bound RLS policies but deliberately leaves them inactive. It creates no
  database roles or grants and adds no production isolation by itself.

Configuration static readiness keeps OpenAI model readiness false in both development and production;
there is no API/worker entrypoint or default composition. The adapter and state-machine code therefore
cannot be made runnable merely by filling an environment variable. Family-sensitive and arbitrary
input remain prohibited. Tasks 7.2, 7.7, 14.1, and 14.3 remain incomplete; this checkpoint changes no
existing 14.x task state.

## Isolated OpenAI fixed-synthetic cloud-smoke security boundary

The test-only smoke process is deliberately separate from `0011`: it has no database, Redis, queue,
channel, object store, API listener, default worker, household ID, user-input port, or arbitrary
prompt source. It can construct only the code-reviewed public fixture and exact request contract for
`gpt-5.4-mini-2026-03-17`. It uses strict structured output, `store: false`, no tools or streaming,
one transport call, fixed byte/token/time/cost limits, and sanitized fixed failures. The returned
decision must pass the same local health-disabled safety classification and post-validator before a
success receipt can be emitted; neither prompt nor answer is retained as evidence.

The live path is currently fail-closed at the GitHub control plane. A 2026-08-25 read-only audit
confirmed that the repository is private, the `openai-synthetic-smoke` Environment does not exist
(404), and `main` branch protection cannot currently be configured through the protection API (403
under the current GitHub plan). The repository must remain private; public visibility is not an
acceptable security workaround. No smoke secret or real dispatch may be created until the owner
moves the private Environment path to a GitHub Enterprise Cloud organization, protects `main`,
creates the Environment with required reviewer/self-review disabled/protected-branch-only deployment,
and records dated read-only evidence. A Pro/Team upgrade alone does not establish all required private
deployment protections. A separately implemented external auditable human-approval mechanism could
be reviewed as an alternative only if it binds the same campaign coordinates before fetch; the
current workflow does not implement one. The workflow's protected-ref condition rejects the current
state before secret use or fetch.

Live authorization is campaign-scoped rather than a durable database reservation. Each manually
approved `workflow_dispatch` deployment to the protected `openai-synthetic-smoke` GitHub Environment
defines a new campaign and can authorize at most one request. The campaign is pinned to repository,
protected `main`, commit SHA, GitHub run ID, `GITHUB_RUN_ATTEMPT=1`, and a positive reviewed kill
epoch. A GitHub rerun has attempt greater than one and must fail before fetch. Failure, cancellation,
timeout, or a lost receipt can mean the request reached OpenAI; the campaign is consumed and cannot
blindly retry. Another call requires a new dispatch and a new Environment approval and is therefore a
new campaign. This design does **not** claim cross-campaign exactly-once behavior.

The dedicated Project/service-account key must be available only to the final live step; checkout,
dependency installation, build, static checks, tests, and ordinary PR/push CI remain secret-free.
The Environment must require a reviewer, disallow self-review, and restrict deployments to protected
`main`. The OpenAI Project must separately enforce the exact-model allowlist, hosted-tools denial,
low request/token limits, spend alert and hard spend limit; no Admin key enters CI. A fixed
project-control attestation records that those synthetic-smoke controls were reviewed, but it is not a
region, data-residency, retention, or family-data approval. Project/Organization retention remains
`unreviewed`; request `store: false` is not proof of zero retention.

Success evidence is body-free and binds commit/run/attempt/kill epoch to the fixed fixture
ID/provenance/review date/SHA-256, serialized request-body digest/byte count, and full request-contract
SHA-256. It also records exactly one request/network call, zero skips, model/policy/price-book IDs,
integer token/cost metrics, latency, a hashed upstream request ID, and strict-output/local-safety
success. A disclosure scan must reject the secret and its transformations, Authorization,
fixture/instructions/generated text, raw request/response bodies, unhashed upstream IDs,
family/channel identifiers, and free-text provider errors. Missing review, a skipped call, an
unscanned artifact, or a receipt with a mismatched digest/count is a failed security gate.

The profile and workflow are implementation evidence only; the first protected live run is currently
prohibited by the missing GitHub controls, not an executable pending test. After those controls are
verified, a future green campaign will prove one fixed-synthetic provider contract and nothing about
`0011` durability, default composition, active RLS, real family data, official WeChat, fallback
providers, or pediatric approval. See the
[OpenAI cloud-smoke runbook](runbooks/openai-synthetic-cloud-smoke.md).

## Verification evidence

- PR #4 [run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811) passed the complete repository/format/type/lint/build/test/OpenSpec gate at commit `48242e8`: 53 test files, 541 tests, and 0 skips.
- Security review of that run found runner-local Redis/PostgreSQL endpoint fragments and expected PostgreSQL constraint-failure `ERROR/DETAIL/STATEMENT` diagnostics containing synthetic UUIDs/fixed test hashes. It found no message body or real external user ID; this is an incomplete CI-log redaction gate, not a claim that a real secret leaked.
- Safety engineering golden set v1.3.0: 19/19 expectations pass; 8 emergency cases have no downgrade and 4 prohibition cases have no failure. Routine cases keep child-development and previous-health-exam interpretation behind the disabled production health-answer gate.
- Phase B2 adds an authenticated same-origin preview only: one selected parser result is reused by two code-owned schema adapters, `unknown` has no storage target, target-form prefill does not save, and field evidence/feedback remains page-local unless the operator explicitly downloads a JSON sample without the source binary.
- The loopback real-text Alpha now defaults its dedicated experimental health-answer switch on. The strict startup parser accepts only `true|false`, the conversation and public status must bind the same value, ordinary requests still perform zero health-record reads, and emergency/diagnosis/prescription/dosage boundaries remain local and unchanged. This does not enable health answers in synthetic, default, or production compositions.
- The real-family release gate remains blocked with `EXPERT_REVIEW_PENDING`.
- The same run used PostgreSQL/pgvector and Redis services and actually executed runtime recovery 8, persistent Mock loop 1, outbox repair 1, PostgreSQL cancellation 1, and queue live 1. The recovery scenarios include an independently `SIGKILL`ed publisher, Redis job loss, retained failure, historical 4/5 retry state under a current 3-attempt policy, and add-before-finalize repair replay.
- Local tests cover migration/static contracts, SQL repositories, fake/injected queue/provider clients, runtime gates, retry/failure fencing, bounded shutdown, and safe-error behavior. Exact test counts are intentionally omitted because they change with the P1 branch and do not strengthen the production claim.
- The preceding isolated pilot evidence is six direct-credential PostgreSQL 17 live files passing
  18/18 with zero skips. It covered four FORCE-RLS business tables, 15 policies, four functions,
  exact ACL/catalog drift, migrator/issuer/runtime direct identities, provisioning, authority-locked
  PAF2 turns, proof server-time/bindings, concurrent one-winner consumption, restart replay denial,
  one-shot cancellation/destruction, teardown, and exact synthetic route composition 2/2.
  Those 46+1 tests are the historical exact-unlistened package count. The later fixed-fixture shell
  passes 55+1 and adds real TLS, index/listener, secret bootstrap, two policy-attested images and an
  exact three-service/three-network Compose candidate. Its pre-deletion fresh full
  HTTPS→PG/network/canary/cleanup E2E printed `LOCAL_PILOT_E2E_OK` and self-cleaned all recorded
  resources. The preceding five-table/21-policy/seven-function stop-use checkpoint adds the immutable
  receipt and HTTP stop-use tests; its 2026-09-01 restart/replay/canary-enhanced fresh Docker E2E also
  printed `LOCAL_PILOT_E2E_OK` and self-cleaned all recorded resources after deletion as the final
  business action. Neither result nor the package count is a released real-data candidate; all 14
  real-data gates remain pending and preflight remains false/false/false.
- P1.3/P1.4 implementation adds the full signed-HTTP/whole API-worker restart, durable rejection aggregate and API-only ACK p95 live scenarios. The 2026-08-24 local Docker full gate executed them with 0 skips; PR #4 predates them, so tasks 5.2 and 5.8 remain unchecked until a corresponding GitHub CI run is recorded. The ACK assertion is focused requirement conformance, not task 15.4's complete multi-path performance report.
- The P1.5 Docker stack reached healthy state locally and passed its fixed delivery/dedup smoke, an
  API/worker restart, and a second host smoke. This result is not the still-missing recorded first
  green of the `local-durable-compose` CI job.
- The OpenAI fixed-synthetic profile has injected-provider/configuration/security tests and a manual
  workflow definition, but the private repository currently lacks the required branch/Environment
  protections and therefore has no permitted live path or accepted run. No API key or raw provider
  body belongs in repository, test output, or evidence; profile existence is not cloud validation.

## Remaining production blockers

- No official WeChat adapter or real provider is approved or composed. The isolated OpenAI
  fixed-synthetic profile cannot run until the private-repository GitHub plan, `main` protection, and
  protected Environment controls are established; even a future accepted result will not approve
  family data. Aliyun NLS/OCR code plus injected-client tests are not cloud validation.
- The GitHub control plane is an explicit blocker: Environment lookup is 404 and private-branch
  protection is unavailable under the current plan (403). The current Environment path requires a
  GitHub Enterprise Cloud organization with evidence for protected `main`, required reviewer, no
  self-review, and protected-branch-only deployment; Pro/Team alone is insufficient evidence. A
  different external auditable approval path needs separate implementation and review. Do not publish
  the repository to bypass this blocker.
- A durable generation-run foundation now exists only for one fixed synthetic fixture. It has no
  retrieval, authorized context assembly, arbitrary-input policy, default composition, or
  product-level end-to-end evidence; the separate stateless smoke runner does not close those gaps,
  and core Agent actions and review decisions remain in-memory.
- The local browser walkthrough only improves M0 synthetic usability. It is not the authenticated management center, has no database/queue/cloud/channel integration, and loses all state on restart. P1.3 is a different isolated harness and does not change those M0 properties.
- Identity governance has PostgreSQL schema/repository and encrypted external-identity lookup, but `0003` is bootstrap-only and refuses non-empty foundations. There is no reviewed upgrade path, real WeChat proof issuer, Agent/worker resolver composition, or live cross-process revocation evidence.
- The onboarding dispatcher exists only as an explicit service component with a fixed local template; it is not wired into the default production worker and has no official-channel evidence.
- The PAF2 keyring/config gate does not provide managed KMS custody, runtime secret-manager
  integration, authorized re-encryption/old-key removal, or a coordinated fingerprint migration.
  Critical health-field protection remains incomplete.
- Composite household integrity, household/principal-scoped transactions, inactive `0010` policies,
  runtime-role preflight, the generic one-table checkpoint, and the isolated five-business-table
  pilot contract do not constitute active application-wide PostgreSQL RLS or a released pilot
  identity boundary. The pilot has concrete principal derivation and isolated startup ACL evidence,
  but real-data session/turn/provider-to-credential composition, managed secret custody, service
  locator/procedure boundaries, composition-wide deletion, and released composition negatives remain
  absent. The fixed-synthetic deletion route does not close those gaps.
- The transactional processor, authorized delivery consumer and P1.3 development-only composition now exist, but the default production worker remains deliberately uncomposed. Query cancellation, synthetic restart code and any future 0-skip harness result do not constitute a reviewed production composition.
- The local Compose run proves only that the fixed synthetic PostgreSQL/Redis application stack was
  started, migrated, smoked, and application-restarted on one host. It does not prove object storage,
  backup/restore, managed services, production role security, or cloud deployment.
- The P1.5 retained stack still awaits its first recorded Compose CI execution. Its fixed public local
  keys/tokens are synthetic fixtures and must never be reused as cloud or production secrets.
- No official WeChat or real Alibaba Cloud call has run. Provider code/injected tests do not prove region, retention, cost, credential, or upstream-cancellation behavior.
- P1.3/P1.4 complete HTTP/whole API-worker restart, durable rejection aggregate and ACK p95 paths passed locally but still require a recorded 0-skip CI result. Official-channel idempotency/status lookup, explicit non-delivery evidence/repair, network partition, real-data composition-wide deletion, physical purge, backup/restore, and signed-object authorization remain absent. The queue repair runbook forbids using receipt-gap repair for `send_uncertain` or directly editing database state.
- P1.3's scoped child-log scan passed in the local live run but cannot close the broader gate. GitHub Actions and service-container logs still require endpoint redaction and suppression/sanitization of expected database `ERROR/DETAIL/STATEMENT` output, followed by a whole artifact/log scan. Synthetic-only input does not waive this production gate.
- Migration `0007`, like `0003`, is fail-closed for non-empty affected tables; a staged production upgrade/backfill procedure does not exist.
- The family retention policy and pediatric expert review/sign-off are not complete.

Until these blockers are closed, only synthetic data is permitted, with external access limited to
the protected one-request OpenAI fixed-synthetic campaign. Health answers, real outbound delivery,
proactive messages, voice, OCR, and web retrieval remain disabled.

# M0 security review with P1.3/P1.4/P1.5 synthetic addendum

- Review date: 2026-08-20
- Scope: synthetic mock-text vertical slice and loopback-only in-memory walkthrough, explicit P1.1 durable loop/P1.2 PostgreSQL-Redis recovery components, the P1.3/P1.4 development-only full-process acceptance composition, and the P1.5 retained local-only development stack
- Production status: blocked

## Resolved findings

The following findings were reproduced before the fix and now have regression coverage:

- Common no-breathing and large medication-ingestion phrases route to emergency.
- Urgent action remains first when the same message also asks for a diagnosis, prescription change, or personalized dose.
- Unrelated negation can no longer bypass diagnosis, dose, or prescription post-validation.
- Outbound delivery is disabled by default; the channel environment is mandatory and a mock adapter is rejected in production.
- A provider not approved for family-sensitive data is never called and receives no prompt or context.
- Generated model decisions are advisory-only and cannot inject record, plan, reminder, or review writes.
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

These controls have code and focused unit coverage, but the full `persistent-synthetic-service.live.test.ts`
has not yet produced a recorded PostgreSQL/Redis CI run with 0 skips. They therefore remain
implementation-review findings, not accepted live or production evidence.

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
- `assertDatabaseRuntimeRoleBaseline` accepts only the fixed runtime duties `tenant_runtime`,
  `ingress_runtime`, `worker_runtime`, `security_recorder`, and `operator`. It fails closed when the
  active/reachable PostgreSQL identity is privileged, owns application schema/tables, can create in
  the schema, or catalog/configuration results are malformed.

These are prerequisites only. No RLS policy, table grant, external role bootstrap, role-separated
runtime pool, or repository-wide migration to the household transaction exists. There is no live
cross-household negative suite running as the actual non-owner production roles. Managed KMS/secret
custody, auditable bulk re-encryption and old-key removal, coordinated fingerprint migration, and
complete critical-health-field protection are also absent. Real family data therefore remains
prohibited.

## Verification evidence

- PR #4 [run 31995209811](https://github.com/wenbapingsi/parenting-assistant/actions/runs/31995209811) passed the complete repository/format/type/lint/build/test/OpenSpec gate at commit `48242e8`: 53 test files, 541 tests, and 0 skips.
- Security review of that run found runner-local Redis/PostgreSQL endpoint fragments and expected PostgreSQL constraint-failure `ERROR/DETAIL/STATEMENT` diagnostics containing synthetic UUIDs/fixed test hashes. It found no message body or real external user ID; this is an incomplete CI-log redaction gate, not a claim that a real secret leaked.
- Safety engineering golden set v1.1.0: 17/17 expectations pass; 8 emergency cases have no downgrade and 4 prohibition cases have no failure.
- The real-family release gate remains blocked with `EXPERT_REVIEW_PENDING`.
- The same run used PostgreSQL/pgvector and Redis services and actually executed runtime recovery 8, persistent Mock loop 1, outbox repair 1, PostgreSQL cancellation 1, and queue live 1. The recovery scenarios include an independently `SIGKILL`ed publisher, Redis job loss, retained failure, historical 4/5 retry state under a current 3-attempt policy, and add-before-finalize repair replay.
- Local tests cover migration/static contracts, SQL repositories, fake/injected queue/provider clients, runtime gates, retry/failure fencing, bounded shutdown, and safe-error behavior. Exact test counts are intentionally omitted because they change with the P1 branch and do not strengthen the production claim.
- P1.3/P1.4 implementation adds the full signed-HTTP/whole API-worker restart, durable rejection aggregate and API-only ACK p95 live scenarios, but PR #4 predates them and the current local environment has no recordable live URLs. Local execution therefore skips these live scenarios. Tasks 5.2 and 5.8 remain unchecked until a full PostgreSQL/Redis gate executes the file with 0 skips. The ACK assertion is focused requirement conformance, not task 15.4's complete multi-path performance report.
- The P1.5 Docker stack reached healthy state locally and passed its fixed delivery/dedup smoke, an
  API/worker restart, and a second host smoke. This result is not the still-missing recorded first
  green of the `local-durable-compose` CI job.

## Remaining production blockers

- No official WeChat adapter or real provider is approved, live-tested, or composed. Aliyun NLS/OCR code and injected-client tests are not cloud validation.
- Core Agent/product decisions remain in-memory. P1.1 intentionally uses only deterministic safety/fallback replies; there is no durable generation-run workflow, retrieval, context assembly or model result persistence.
- The local browser walkthrough only improves M0 synthetic usability. It is not the authenticated management center, has no database/queue/cloud/channel integration, and loses all state on restart. P1.3 is a different isolated harness and does not change those M0 properties.
- Identity governance has PostgreSQL schema/repository and encrypted external-identity lookup, but `0003` is bootstrap-only and refuses non-empty foundations. There is no reviewed upgrade path, real WeChat proof issuer, Agent/worker resolver composition, or live cross-process revocation evidence.
- The onboarding dispatcher exists only as an explicit service component with a fixed local template; it is not wired into the default production worker and has no official-channel evidence.
- The PAF2 keyring/config gate does not provide managed KMS custody, runtime secret-manager
  integration, authorized re-encryption/old-key removal, or a coordinated fingerprint migration.
  Critical health-field protection remains incomplete.
- Composite household integrity, household-scoped transactions, and runtime-role preflight do not
  constitute PostgreSQL RLS or production role separation. Policies, grants, role bootstrap,
  role-separated pools, repository migration, and live negative tests under real non-owner roles are
  all unimplemented.
- The transactional processor, authorized delivery consumer and P1.3 development-only composition now exist, but the default production worker remains deliberately uncomposed. Query cancellation, synthetic restart code and any future 0-skip harness result do not constitute a reviewed production composition.
- The local Compose run proves only that the fixed synthetic PostgreSQL/Redis application stack was
  started, migrated, smoked, and application-restarted on one host. It does not prove object storage,
  backup/restore, managed services, production role security, or cloud deployment.
- The P1.5 retained stack still awaits its first recorded Compose CI execution. Its fixed public local
  keys/tokens are synthetic fixtures and must never be reused as cloud or production secrets.
- No official WeChat or real Alibaba Cloud call has run. Provider code/injected tests do not prove region, retention, cost, credential, or upstream-cancellation behavior.
- P1.3/P1.4 complete HTTP/whole API-worker restart, durable rejection aggregate and ACK p95 implementation still require a 0-skip live CI result. Official-channel idempotency/status lookup, explicit non-delivery evidence/repair, network partition, deletion, backup/restore, and signed-object authorization remain absent. The queue repair runbook forbids using receipt-gap repair for `send_uncertain` or directly editing database state.
- P1.3's scoped child-log scan also requires live evidence and cannot close the broader gate. GitHub Actions and service-container logs still require endpoint redaction and suppression/sanitization of expected database `ERROR/DETAIL/STATEMENT` output, followed by a whole artifact/log scan. Synthetic-only input does not waive this production gate.
- Migration `0007`, like `0003`, is fail-closed for non-empty affected tables; a staged production upgrade/backfill procedure does not exist.
- The family retention policy and pediatric expert review/sign-off are not complete.

Until these blockers are closed, only synthetic local data is permitted. Health answers, real outbound delivery, proactive messages, voice, OCR, and web retrieval remain disabled.

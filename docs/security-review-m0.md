# M0 security review with P1 foundation addendum

- Review date: 2026-08-14
- Scope: synthetic mock-text vertical slice plus separately tested, uncomposed P1 persistence/queue foundations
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

## Verification evidence

- `npm run check` is the required integrated gate for repository checks, format, typecheck, lint, build, tests, and OpenSpec strict validation. The P1 branch must record its final local/remote result separately; this document does not infer it from targeted package tests.
- Safety engineering golden set v1.1.0: 17/17 expectations pass; 8 emergency cases have no downgrade and 4 prohibition cases have no failure.
- The real-family release gate remains blocked with `EXPERT_REVIEW_PENDING`.
- PostgreSQL and Redis suites have explicit live modes, but this workstation skips them unless `PA_DB_MIGRATION_TEST_URL` and `PA_REDIS_TEST_URL` are supplied.
- PR CI is configured with pgvector/PostgreSQL and Redis services and plans to pass both live-test variables. This is configuration evidence only until the first remote CI run actually succeeds.
- Local tests cover migration/static contracts, SQL repositories, fake/injected queue/provider clients, runtime gates, retry/failure fencing, bounded shutdown, and safe-error behavior. Exact test counts are intentionally omitted because they change with the P1 branch and do not strengthen the production claim.

## Remaining production blockers

- No official WeChat adapter or real provider is approved, live-tested, or composed. Aliyun NLS/OCR code and injected-client tests are not cloud validation.
- Core Agent/product decisions remain in-memory. PostgreSQL governance, durable ingress, outbox/reconciliation and BullMQ adapters exist, but no production conversation processor→delivery outbox→independent channel sender is composed.
- Identity governance has PostgreSQL schema/repository and encrypted external-identity lookup, but `0003` is bootstrap-only and refuses non-empty foundations. There is no reviewed upgrade path, real WeChat proof issuer, Agent/worker resolver composition, or live cross-process revocation evidence.
- Unbound ingress writes an onboarding ledger, but there is no onboarding dispatcher. It must not be described as a delivered join message.
- `NodeAes256GcmFieldProtector` is a single-key prototype without key IDs, a keyring, rotation, or historical-key decryption. Critical health-field protection is also incomplete.
- Composite household integrity does not constitute PostgreSQL RLS or production role separation; both remain unimplemented.
- The safe transactional worker is only a boundary/factory. There is no production processor, delivery outbox consumer, outbound authorization re-resolution, PostgreSQL query cancellation, or restart/data-loss runbook.
- The local compose and synthetic corpus are development assets only; they do not prove that PostgreSQL, Redis, or object storage was started, migrated, restored, or secured for production.
- No official WeChat or real Alibaba Cloud call has run. Provider code/injected tests do not prove region, retention, cost, credential, or upstream-cancellation behavior.
- Real-channel idempotency, lease-expiry/restart races, deletion, backup/restore, signed-object authorization, and CI live-service execution still require evidence.
- The family retention policy and pediatric expert review/sign-off are not complete.

Until these blockers are closed, only synthetic local data is permitted. Health answers, real outbound delivery, proactive messages, voice, OCR, and web retrieval remain disabled.

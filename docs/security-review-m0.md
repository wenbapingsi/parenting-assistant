# M0 security review with P1 foundation addendum

- Review date: 2026-08-14
- Scope: synthetic mock-text vertical slice plus uncomposed P1 engineering foundations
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

## Verification evidence

- `npm run check`: repository checks, format, typecheck, lint, build, tests, and OpenSpec strict validation pass.
- Safety engineering golden set v1.1.0: 17/17 expectations pass; 8 emergency cases have no downgrade and 4 prohibition cases have no failure.
- The real-family release gate remains blocked with `EXPERT_REVIEW_PENDING`.
- The PostgreSQL migration suite includes live disposable-schema tests, but they are skipped unless `PA_DB_MIGRATION_TEST_URL` is supplied.
- Final integrated evidence is 28 passing test files with 247 passing tests and 2 skipped live PostgreSQL tests. The provider subset has 43 passing tests, including precise NLS status handling, token single-flight, endpoint allowlisting, output bounds, media magic checks, and sanitized permanent-authentication failures.

## Remaining production blockers

- No official WeChat adapter or real provider is approved, live-tested, or composed. Aliyun NLS/OCR code and injected-client tests are not cloud validation.
- Core product and identity-governance state remains in-memory. PostgreSQL transactional-outbox SQL/repository code exists, but live PostgreSQL execution, business-transaction enqueue, Redis publication/consumption, worker composition, and restart recovery are not verified.
- Identity invitations, bindings, handoffs, and sessions have no PostgreSQL schema/repository, encrypted external-identity lookup, real WeChat proof issuer, or Agent/worker resolver connection; revocation therefore has no cross-process production guarantee.
- The migration has composite household integrity but does not claim PostgreSQL RLS or production role separation.
- The local compose and synthetic corpus are development assets only; they do not prove that PostgreSQL, Redis, or object storage was started, migrated, restored, or secured for production.
- Real-channel idempotency, lease-expiry races on live PostgreSQL, provider cancellation after upstream completion, keyed content fingerprints, deletion, backup/restore, and signed-object authorization still require implementation and integration tests.
- The family retention policy and pediatric expert review are not complete.

Until these blockers are closed, only synthetic local data is permitted. Health answers, real outbound delivery, proactive messages, voice, OCR, and web retrieval remain disabled.

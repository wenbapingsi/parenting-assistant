> Preparation-only change: completion here does not make the pilot runnable or permit family data.
> A durable proof consumer, secret bootstrap, HTTPS entrypoint, isolated composition, deletion/purge,
> backup/restore, retention, consent, and release evidence remain separate gates.

## 1. Offline authority bootstrap

- [x] 1.1 Add exact owner-only provisioning policies without widening the runtime role ACL
- [x] 1.2 Implement one-shot empty-boundary provisioning for exactly one household, husband, and wife
- [x] 1.3 Prove direct-credential migration/provision separation, rollback, non-adoption, exact counts,
      FORCE-RLS retention, fixed errors, and default-runner isolation on PostgreSQL 17

## 2. Uncomposed authenticated HTTP kernel

- [x] 2.1 Add strict proof-consumer, session-codec, host-idempotency, and private-turn ports whose
      principal and authority cannot come from request content
- [x] 2.2 Add exact loopback-HTTPS Host/Origin/Fetch-Metadata, secure cookie, CSRF, body/header bounds,
      no-store, fixed-error, and method-denial behavior
- [x] 2.3 Add login, private-turn submit, and exact private-turn pull routes with local safety only and
      no provider/channel/queue/outbox/Skill capability
- [ ] 2.4 Add adversarial Fastify-inject tests for proof replay contract, session tamper/expiry/audience,
      CSRF/cross-site/host, idempotency replay/conflict, principal substitution, spouse isolation,
      dependency absence, and response/log minimization

## 3. Review and handoff

- [x] 3.1 Complete independent security review and full repository/OpenSpec gates
- [x] 3.2 Update pilot traceability/runbook while keeping all real-data gates, runnable entrypoints,
      deployed secret custody, durable proof redemption, and exact composition evidence pending

> Implementation evidence (2026-08-28): offline direct-credential PostgreSQL 17 provisioning passes
> 15/15 and the dependency-injected API session/route suites pass 17/17. The route-test proof
> consumer is process-memory fake state only. There is no `index.ts`, listener, health route,
> Compose service, proof issuer/ledger/consumer implementation, secret bootstrap, provider, channel,
> queue, outbox, or dynamic Skill capability. POST still evaluates local safety before the
> repository's authority-locked transaction; a future runnable composition must put the code-owned
> reply policy in that critical transaction or an equivalent reviewed atomic boundary. Independent
> review reports P0=0/P1=0 for this uncomposed preparation slice, and the full repository gate passes
> 977 tests with 39 optional live skips; the four scoped pilot PostgreSQL 17 files separately pass
> 15/15 with zero skips. Task 2.4 remains pending because API tests use
> one principal and a fixed fake request-ID deriver; spouse/same-key isolation is proven only by the
> lower repository's scoped-ID tests, not through the HTTP kernel. A concrete host deriver and durable
> proof redemption will require a reviewed extension to the current exact three-table catalog. No
> real-data gate is closed.

> Superseded implementation note (2026-08-28): the evidence block above remains historical and does
> not change this change's original checkboxes. `implement-local-pilot-durable-auth` now has the
> reviewed fourth proof table, 15 policies, migrator/issuer/runtime direct roles, concrete proof and
> request-ID implementations, HTTP spouse same-key evidence, and authority-locked reply policy. The
> Those historical focused counts and the structural composition limit are now superseded by
> `compose-exact-unlistened-local-pilot`. The pilot remains unlistened/non-runnable and all 14
> real-data gates remain pending.

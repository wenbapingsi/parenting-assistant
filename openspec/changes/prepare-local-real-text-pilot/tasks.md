## 1. Preflight-only control plane

- [x] 1.1 Add a code-owned manifest fixing one household, husband and wife, text-only local pull, zero
      external/high-risk capabilities, no entrypoint, and `acceptsFamilyData: false`
- [x] 1.2 Add a typed planning marker that defaults false, lowers application readiness when true,
      and cannot be combined with an existing runnable profile
- [x] 1.3 Add a fixed preflight evaluator and read-only CLI that remain not ready under every
      configuration and disclose no configured secrets or dependency URLs
- [x] 1.4 Add unit tests and operator documentation proving the preflight has no database write,
      listener, network, channel, or filesystem-write capability

## 2. P0 controls required before any real family text

- [ ] 2.1 Complete field-level collection, storage, log, backup, export, and future-provider disclosure
      inventory for every field in the target text flow
- [ ] 2.2 Obtain dated family/privacy approval for retention, deletion, backup rotation, and export
      rules; replace every applicable TBD in `docs/data-retention-policy.md`
- [ ] 2.3 Implement household-deletion initiation that immediately and atomically stops normal use
      across sessions, reads, Agent context, queued work, provider calls, and outbound dispatch
- [ ] 2.4 Implement bounded physical purge and backup-expiry progress with failure recovery and
      auditable, non-sensitive status
- [ ] 2.5 Activate and force RLS with least-privilege external roles/grants and role-separated pools;
      pass cross-household and cross-member negative tests under actual non-owner identities
- [ ] 2.6 Move key material out of ordinary files into reviewed local secret custody and prove key
      lifecycle, old-key handling, and complete sensitive-field coverage
- [ ] 2.7 Complete a whole-process/container/artifact log disclosure scan using representative private
      canaries without retaining their values as evidence
- [ ] 2.8 Record provider-data-handling scope attestation even with zero providers, proving the pilot
      composition has no direct or indirect provider or network-egress path
- [ ] 2.9 Obtain dated husband/wife consent and qualified pediatric safety review; ordinary health
      answers remain disabled

> 2026-08-26 RLS mechanism checkpoint: a test-only contract now creates a random non-owner,
> non-superuser, non-`BYPASSRLS` session identity over one canonical direct-`household_id` table and
> proves missing-scope/cross-household CRUD denial plus same-household minimum CRUD under
> `ENABLE/FORCE RLS`. It does not activate the application policies or supply the full table,
> command, member-private, service-locator, bootstrap, grant, or role-pool matrix, so 2.5 and
> `active_rls_roles` remain open.

> 2026-08-27 candidate-database checkpoint: `withPrincipalTransaction` now propagates validated
> household/member IDs through transaction-local GUCs, but those caller-asserted values remain
> forgeable context rather than authentication or authorization. A sibling
> `packages/db/pilot-migrations` contract, deliberately undiscoverable by the default runner, defines
> only local-pilot households, members, and encrypted member-private turns. An externally
> bootstrapped direct non-owner `LOGIN` receives exact command/column ACLs, and all three relations
> use real `ENABLE/FORCE RLS`. Six targeted static contract tests pass. On Docker PostgreSQL 17, one
> repository live test also passes in a random independent database, covering direct non-owner
> session authorization, three FORCE tables/eight policies (six runtime plus two migrator-only
> provisioning INSERT policies)/exact ACLs, no/wrong context,
> household/spouse-private isolation, own insert/select/`FOR SHARE`, direct
> `UPDATE`/`DELETE`/`TRUNCATE` denial, revoked/deleting turn denial, and fail-closed non-empty plus
> successful empty teardown while retaining external roles. A follow-on direct-password PG17 live
> test 1/1 now proves a same-client pre-ledger migrator gate, exact startup catalog/ACL attestation,
> one-shot principal connection destruction and adversarial structural drift. A fixed private-turn
> repository now adds household→member authority locks, scoped-PRF internal UUIDs, PAF2/AAD, exact
> replay and bidirectional deletion/revocation race tests (unit/live 12/12). A preparation-only strict
> six-file reader adds 29/29 path/material/disposal tests. A 2026-08-28 follow-on preparation change
> now adds an exact-empty `1/2/0` offline spouse provisioner (direct-PG17 15/15) and an uncomposed
> authentication/private-turn Fastify kernel (session/routes 17/17). The proof consumer in tests is
> process-memory fake state only; there is no concrete durable proof issuer/ledger/consumer,
> `index.ts`, listener, Compose service, deployed secret custody, or durable isolated
> database/volume. The request-ID deriver is also a fixed fake, so spouse/same-key HTTP evidence is
> pending; durable proof state requires a later reviewed extension/re-attestation of the exact
> three-table catalog. POST also runs local safety before the repository authority-locked transaction,
> so a future runnable composition must place the code-owned reply policy inside that critical
> transaction or an equivalent reviewed atomic boundary. There is still no runnable composition. A
> household-only `deleting` transition also leaves the member self-row visible until revocation.
> Therefore 2.3, 2.5, 2.6 and every corresponding release gate remain open; no checkbox changes.

> 2026-08-26 stop-use foundation: deletion now atomically fences household authority, credentials,
> active outbound/model calls, active publisher/reconciliation leases and prepared repair leases.
> Tenant/service publish, repair, receipt-gap and expired-delivery recovery paths lock and revalidate
> an active household before changing durable state; PostgreSQL two-connection tests cover both
> linearization directions and skip-locked progress for a second household. This does not prove that
> a non-cancellable BullMQ command cannot deliver a late ID-only job after its database lease expires;
> downstream authority still prevents its consumption, decryption or external effect. The first
> candidate excludes Redis/workers entirely, and 2.3/`deletion_stop_use` remain open until the exact
> runnable composition, deletion API/receipt and physical lifecycle pass acceptance.

> Local integration evidence (2026-08-26): the Docker PostgreSQL/Redis full gate ran 89 test files
> and 905 tests with zero skips, including the one-table non-owner FORCE-RLS proof and the
> two-connection background lease/deletion races. This is implementation evidence only and changes
> no release-gate or task checkbox.

## 3. P1 pilot composition and release evidence

- [ ] 3.1 Design and review the local authenticated pull surface and two-member session lifecycle
- [ ] 3.2 Compose only the approved text flow on Docker with official channels, external outbound,
      generation, ASR, OCR, web retrieval, proactive messages, and ordinary health answers absent
- [ ] 3.3 Run deletion stop-use, physical purge, restore-without-reactivation, cross-role isolation,
      crash recovery, and zero-egress acceptance suites against the exact candidate composition
- [ ] 3.4 Add evidence verification that cannot be supplied by environment values, then complete an
      independent pilot release review
- [ ] 3.5 Introduce any runnable or family-data-accepting entrypoint only in a later OpenSpec change;
      this preparation change must remain permanently fail-closed

> Superseded implementation note (2026-08-28): the earlier checkpoint narrative above intentionally
> preserves this change's historical task semantics. `implement-local-pilot-durable-auth` now supplies
> four business tables plus ledger/15 policies/three direct roles, concrete proof and request-ID
> implementations, authority-locked reply policy, and cancellation evidence. It does not complete
> 3.1–3.5, close any of the 14 real-data gates, or make preflight runnable.
> `compose-exact-unlistened-local-pilot` subsequently seals the seven-file and same-bundle route
> composition boundary; it still does not complete 3.1–3.5 or authorize real data.

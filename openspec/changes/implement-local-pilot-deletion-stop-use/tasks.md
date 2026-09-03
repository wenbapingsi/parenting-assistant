> Synthetic-only checkpoint. Completing every task below still leaves all 14 real-data gates
> pending and keeps `ready/runnable/acceptsFamilyData=false/false/false`.

## 1. Exact `0002` database contract (`local-pilot-deletion-stop-use`)

- [x] 1.1 Add the offline-only `0002` up/down migration, exact-prefix ledger checks, proof authority
      fencing and stop-use-pristine-only downgrade refusal
- [x] 1.2 Add the minimized immutable receipt relation, irreversible household transition trigger,
      durable member/proof authority fence and exact catalog/policy/ACL inventory assertions
- [x] 1.3 Add the direct-runtime-only `SECURITY DEFINER` routine with fixed search path, lock order,
      husband authority, atomic transition and same-request replay/conflict semantics
- [x] 1.4 Add static migration tests and direct-role PostgreSQL tests for drift, wrong role, direct
      table mutation, receipt immutability and non-destructive down behavior

## 2. Sealed runtime capability (`local-pilot-deletion-stop-use`)

- [x] 2.1 Add the exact deletion input/receipt types and a repository that invokes only the reviewed
      routine with no generic query, client or transaction escape
- [x] 2.2 Extend runtime startup attestation and the branded bundle with exact deletion capability,
      one-shot error-release and disposed lifecycle tests
- [x] 2.3 Prove same-bundle binding, server-derived coordinates, abort/connection-loss behavior and
      exact receipt replay after process replacement

## 3. HTTPS deletion surface (`local-pilot-deletion-stop-use`)

- [x] 3.1 Add `POST /pilot/v1/household/deletion-requests` with exact content type/body, session,
      husband-only
      permission, CSRF and principal-bound idempotency admission
- [x] 3.2 Return only the fixed no-store receipt projection after commit, expire the session cookie,
      and make proof/turn paths fail closed after stop-use while readiness stays non-authoritative
- [x] 3.3 Add API and real TLS socket tests for invalid input, wife/foreign principal, replay,
      conflicting key, commit-before-success, disconnect and bounded shutdown

## 4. Concurrency and fresh composition evidence (`local-pilot-deletion-stop-use`)

- [x] 4.1 Add two-connection PostgreSQL tests for both turn/proof/deletion linearization directions,
      two concurrent deletion IDs and progress isolation
- [x] 4.2 Update offline bootstrap, exact migration receipt, runtime/image policy and supported
      launcher attestations to require the `0001+0002` catalog without adding runtime migration
- [x] 4.3 Extend the fresh synthetic E2E with final-business-action deletion, API restart, same-ID
      receipt replay, post-stop-use denial, database/log/container scans and exact resource cleanup

## 5. Review and release-state guard (`local-pilot-deletion-stop-use`)

- [x] 5.1 Run focused static/unit/live tests, strict OpenSpec validation, formatting, typecheck, lint
      and the root repository gate with only synthetic fixtures
- [x] 5.2 Complete independent P0/P1 review of the definer routine, lock graph, commit ambiguity,
      receipt privacy, runtime capability and E2E evidence
- [x] 5.3 Update operator/security/traceability documentation while proving all 14 real-data gates
      remain pending and preflight remains false/false/false

> No task in this change implements physical purge, export, backup expiry/restore, retention or
> consent. Those require later reviewed changes even after this checkpoint is fully green.

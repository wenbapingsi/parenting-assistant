> Preparation-only change: no completed item makes the pilot runnable or permits family data.

## 1. Durable proof lifecycle

- [x] 1.1 Add exact body-free proof issuance/redemption state to the standalone pilot catalog
- [x] 1.2 Implement offline registration and atomic runtime redemption with active member/version locks
- [x] 1.3 Prove concurrent/restart replay denial, time/audience/purpose mismatch, revocation/deletion,
      exact ACL/RLS/catalog drift, one-shot connections, and fail-closed down on PostgreSQL 17

## 2. Concrete authenticated request processing

- [x] 2.1 Implement and zeroize a purpose-separated principal-bound request-ID deriver
- [x] 2.2 Move local safety/reply policy inside the repository authority-locked transaction
- [x] 2.3 Add fixed operation deadlines and cancellation propagation across proof, derivation, policy,
      encryption, storage, and exact pull
- [x] 2.4 Add adversarial API/repository tests for spouses, replay/conflict, timeout, revoke/delete races,
      malformed ports/results, and dependency absence

## 3. Review and handoff

- [x] 3.1 Complete independent security review and direct-credential PostgreSQL evidence
- [x] 3.2 Run full repository and all strict OpenSpec gates
- [x] 3.3 Update runbook, release gates, security review, and traceability without closing real-data gates

> Historical focused evidence (2026-08-28): this change originally passed five direct-credential
> PostgreSQL 17 pilot live files at 16/16 and six focused API files at 41/41. The fixed
> 10-second scope covers deadline, request abort, and response close; proof connect/query/COMMIT
> cancellation destroys the one-shot physical connection. Independent review found no remaining
> P0/P1 in this preparation-only slice, and the root gate then passed 1,024 tests with five
> strict OpenSpec changes valid. The boundary still has no `index.ts`, listener, HTTPS/Compose/secret
> bootstrap, real provider, route-to-real-PG credentialed composition, or real-data approval. That
> composition limit and those counts are superseded by `compose-exact-unlistened-local-pilot`; this
> historical change's task semantics and real-data prohibition remain unchanged.

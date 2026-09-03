## Why

当前 synthetic local pilot 已能在 exact 三服务三网络边界内完成固定公开语料的
HTTPS→PostgreSQL 路径，但还没有一条由当前已认证 principal 发起、在返回成功前原子
停止整个家庭使用的路径。只把 household 改为 `deleting` 也不足够：必须在同一事务中
撤销 member authority、使未消费 proof 失效、保留不可变 receipt，并对与 turn/proof 并发的两个
线性化方向给出证据。

本 change 只实现这个 synthetic-only stop-use checkpoint。它不删除业务行、不处理备份，也不将
任何 real-data gate 从 pending 改为通过。

## What Changes

- Add an offline-only pilot migration `0002` that extends the exact catalog with irreversible
  stop-use state invariants and one immutable, body-free deletion receipt per household; the
  household authority fence makes every unused proof unusable without rewriting proof rows.
- Add one narrowly granted `SECURITY DEFINER` routine. It accepts only server-derived request and
  principal coordinates, locks household then members in a fixed order, validates the fixed
  synthetic system administrator, transitions `active/0` to `deleting/1`, revokes both members,
  makes unused proofs unusable through the same authority fence, and writes the receipt in one
  transaction.
- Extend the sealed runtime database bundle with one deletion capability rather than a generic query
  or mutation port. Every operation continues through an error-released one-shot connection, while
  the durable database fence blocks proof/turn work and permits exact deletion replay.
- Add `POST /pilot/v1/household/deletion-requests` with exact session, CSRF, content-type,
  confirmation and
  idempotency admission. Success is returned only after the database commit and contains only the
  fixed receipt projection; the session cookie is expired in that response.
- Add direct-PostgreSQL, API, real TLS, concurrency, restart and fresh destructive E2E evidence for
  turn/proof/deletion races, durable receipt replay, post-stop-use denial, disclosure scanning and
  exact resource cleanup.
- Keep all 14 real-data gates `pending` and keep
  `ready=false`, `runnable=false`, `acceptsFamilyData=false`, including after exact E2E and
  independent review.

### Non-goals

- No physical purge, backup expiry, restore drill, export, retention approval, family consent,
  pediatric approval or real-data release review.
- No real family text, operator-selected text, provider/model, channel, Redis, queue, worker,
  outbox, object storage or executable Skill.
- No general household-governance API, arbitrary deletion reason, client timestamp, administrator
  database credential, runtime migration or runtime provisioning.
- No claim that this checkpoint closes `deletion_stop_use`, `active_rls_roles`,
  `negative_isolation` or any other real-data gate.

## Capabilities

### New Capabilities

- `local-pilot-deletion-stop-use`: Synthetic-only, receipt-backed and concurrency-tested stop-use
  path for the exact local-pilot household.

### Modified Capabilities

None. The real-text pilot remains unreleased and permanently fail-closed in this change.

## Dependencies

- `implement-local-pilot-durable-auth` for proof/member/turn authority and the pilot migration
  ledger.
- `compose-exact-unlistened-local-pilot` for the same-bundle runtime capability and exact HTTP
  principal derivation.
- `run-synthetic-only-local-pilot-shell` and
  `initialize-and-exercise-synthetic-local-pilot` for TLS, the three-service deployment, fresh
  synthetic bootstrap, E2E evidence and exact cleanup.
- PostgreSQL 17 and the already reviewed direct migrator/issuer/runtime role model.

## Rollout Assumptions

- Migration `0002` is applied only by the offline migrator under the existing ledger/advisory-lock
  contract. Runtime startup never applies or repairs it.
- A `0001`-only volume is rejected by the new runtime until the supported offline path records the
  exact `0002` checksum. Fresh E2E uses a newly created synthetic volume and never adopts an
  unrelated volume.
- The route remains limited to the two fixed synthetic principals and the code-owned fixture profile.
  No rollout step permits family data.

## Breaking-change Impact

- Exact catalog, policy/function/ACL inventory and migration-prefix attestations change from `0001`
  to `0001+0002`; stale runtime images, bundles and volumes fail closed.
- The runtime bundle gains one branded method without exposing a Pool, transaction or arbitrary
  query capability. Structural test doubles and old composition hashes must be updated rather than
  accepted by duck typing.
- The synthetic HTTPS API gains one route. Existing turn/session behavior before deletion is
  unchanged, and the fixed readiness response continues to say `acceptsFamilyData:false` rather
  than becoming deletion evidence.
- There is no production API or real-data compatibility promise because the affected profile remains
  synthetic-only and unreleased.

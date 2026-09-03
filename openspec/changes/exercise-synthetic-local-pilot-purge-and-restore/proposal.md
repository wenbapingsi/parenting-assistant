## Why

The fixed-public-fixture local pilot now has an atomic, receipt-backed stop-use path and a fresh
Docker E2E that proves authority remains stopped across API replacement. It deliberately leaves
encrypted turns and proof-ledger rows in place, has no backup artifact, and has no restore discipline
that survives rollback to a pre-deletion database image.

The next safe step is another synthetic-only checkpoint: physically remove the current pilot's
proof/turn payload rows, exercise an encrypted pre-stop cold backup, and prove a restore cannot make
old authority observable. This work must remain distinct from approved retention, production backup
operations, provider-side deletion, and every real-data release gate.

## What Changes

- Add exact offline-only pilot migrations
  `0003_local_pilot_purge_restore.up.sql` and
  `0003_local_pilot_purge_restore.down.sql` after the exact `0001+0002` prefix. They add one
  immutable, body-free purge receipt/tombstone and the single narrow
  `pa_local_pilot_apply_purge_watermark` routine while preserving the `deleted/1` household,
  revoked members, deletion receipt, and stop-use epoch.
- Require a fourth externally bootstrapped direct `LOGIN` maintenance service role. Its random SCRAM
  password exists only under a private `recovery-secrets` root outside PGDATA and every business
  backup, and is never mounted into the API or ordinary serving Compose. The role has no membership or
  table DML and receives only database `CONNECT`, schema `USAGE`, and
  `pa_local_pilot_apply_purge_watermark` `EXECUTE`; only the network-none recovery image may use it
  with `listen_addresses=''`, a private Unix socket, and an exact local SCRAM HBA rule, never TCP.
- Add a canonical append-only monotonic authority watermark outside the rollback-prone business
  database and outside every business backup. Its minimized authenticated records bind the fixed
  synthetic household, deletion receipt, stop-use epoch, purge epoch, exact catalog prefix, and hash
  chain without containing fixture text, ciphertext, proof/session material, or archive keys.
- Add an encrypted pre-stop cold backup artifact created only while the HTTPS/API/PostgreSQL serving
  stack is stopped and the exact source volume is mounted read-only in a network-none one-shot
  process. The archive key is generated independently from every pilot runtime key and stored outside
  the archive.
- Restore only into a fresh quarantine volume with no listener, worker, provider, channel, DNS, or
  external network. Before any serving process can start, recovery must validate the archive and
  watermark, replay stop-use, purge restored proof/turn payloads, and pass exact epoch/catalog/row
  attestation.
- Add crash/restart, tamper, stale-backup, missing-watermark, idempotency, disclosure, and destructive
  fresh Docker E2E evidence. Cleanup is limited to invocation-owned synthetic archives, keys,
  watermark files, containers, networks, volumes, and bundle targets.
- Keep all 14 real-data gates `pending` and keep
  `ready=false`, `runnable=false`, `acceptsFamilyData=false`, even after all implementation,
  E2E, and review tasks pass.

### Non-goals

- No real family data, operator-selected text, arbitrary household, production schedule, approved
  retention/deletion deadline, family consent, export, pediatric approval, or release review.
- No claim that this checkpoint closes `physical_purge`, `backup_restore`,
  `deletion_stop_use`, `retention_approval`, or any other real-data gate.
- No production KMS/HSM, durable credential custody, storage-medium forensic erasure, cloud backup,
  object-store lifecycle, provider-side deletion, or disaster-recovery service-level objective.
- No provider/model, official channel, Redis, queue, worker, outbox, object storage, executable Skill,
  external egress, or new family-data entrypoint.
- No purge of the `deleted/1` household authority row, revoked member tombstones, immutable deletion
  receipt, or immutable purge receipt. The purge receipt fields are exactly `purge_request_id`,
  `household_id`, `deletion_request_id`, `requested_by_member_id`, `stop_use_epoch`,
  `purge_epoch`, `watermark_sequence`, fixed `status=active_payload_purged`, `stopped_at`, and
  `purged_at`; their fixed synthetic identifiers are not an approved real-data tombstone policy.
- No use of migration down, Compose down, Docker volume destruction, or E2E cleanup as evidence that
  the business purge itself completed.

## Capabilities

### New Capabilities

- `synthetic-local-pilot-purge-restore`: Offline, rollback-fenced purge and quarantine-restore
  checkpoint for the exact fixed-public-fixture local pilot.

### Modified Capabilities

None. The real-text pilot preflight and its 14 release gates remain unchanged.

## Dependencies

- `implement-local-pilot-deletion-stop-use` for the irreversible `deleting/1` authority fence,
  immutable deletion receipt, exact API replay, and post-stop-use denial.
- `initialize-and-exercise-synthetic-local-pilot` for fresh synthetic volume/bundle ownership,
  offline initialization, and exact destructive-harness cleanup.
- `run-synthetic-only-local-pilot-shell` for the exact images, three-service network boundary,
  runtime disclosure scans, and synthetic-only listener.
- The rollback-independent watermark and pre-serving restore principle frozen by
  `define-safe-skill-capability-architecture`; this change applies only the narrow household epoch
  invariant and does not add a Skill runtime.
- PostgreSQL 17 and the existing exact migration ledger/advisory-lock/catalog-attestation model.

## Rollout Assumptions

- `0003_local_pilot_purge_restore.up.sql` is installed only by the offline migrator before the
  pre-stop cold backup is created; `0003_local_pilot_purge_restore.down.sql` is never a purge or
  restore path.
  Runtime startup requires the exact `0001+0002+0003` prefix but never applies, repairs, purges, backs
  up, or restores it.
- The maintenance role is created outside the migration as a direct `LOGIN`, owns no object, has no
  membership or escalation attributes, and receives no table or sequence privilege. Its credential
  is generated independently and published only to the exact private `recovery-secrets` root.
- The recovery process is one-shot and network-none. Its PostgreSQL starts with
  `listen_addresses=''`; maintenance authenticates only over a private Unix socket and exact local
  SCRAM HBA rule, never TCP. The credential is never present in PGDATA, a business backup, a running
  pilot service, or ordinary Compose. Temporary sockets and owned secret bytes are removed before any
  restored volume may be promoted.
- The cold backup intentionally precedes stop-use so the restore drill exercises the dangerous
  rollback case. The authoritative watermark, not the backup's household/member state, decides which
  stop-use and purge epochs must be replayed.
- All paths and Docker resources are canonical, initially absent, private, invocation-bound, and
  fail closed on identity drift. No unrelated existing resource is adopted or deleted.

## Breaking-change Impact

- Exact pilot catalog and offline marker expectations advance from `0001+0002` to
  `0001+0002+0003`; stale runtime/recovery images, archives, bundles, and volumes fail closed.
- A separate recovery image/command and external artifact contract are added without widening the
  API/runtime bundle or existing three-service serving topology.
- The deletion receipt remains replayable after purge/restore, the household is terminal
  `deleted/1`, and proof/turn rows are physically absent. Existing stop-use/purge semantics cannot
  be rolled back or downgraded.
- There is no production or real-data compatibility promise because every affected value and
  artifact belongs to one fixed public synthetic fixture.

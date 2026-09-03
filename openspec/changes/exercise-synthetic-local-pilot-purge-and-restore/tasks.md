> Fixed-public-fixture synthetic checkpoint only. Completing every task below still leaves all 14
> real-data gates pending and keeps
> `ready/runnable/acceptsFamilyData=false/false/false`. It does not complete the existing real-pilot
> or Skill retention/purge/restore tasks.
>
> The purge receipt field order is frozen everywhere as `purge_request_id`, `household_id`,
> `deletion_request_id`, `requested_by_member_id`, `stop_use_epoch`, `purge_epoch`,
> `watermark_sequence`, `status=active_payload_purged`, `stopped_at`, `purged_at`.

## 1. Freeze the purge/restore boundary (`synthetic-local-pilot-purge-restore`)

- [x] 1.1 Freeze the exact five-table field inventory, proof/turn physical-purge set, retained
      `deleted/1` household/revoked-member/deletion-receipt/purge-receipt tombstones, the exact ten
      purge-receipt fields, and prohibited retained fields
- [x] 1.2 Freeze the pre-stop cold-backup sequence, rollback-independent watermark authority,
      quarantine-before-serving rule, and synthetic-only threat model
- [x] 1.3 Add static boundary tests proving no provider/channel/queue/worker/object-store/Skill,
      family-data input, real-data profile, or widened serving API/runtime capability is introduced

## 2. Exact offline purge migration files and maintenance identity
(`synthetic-local-pilot-purge-restore`)

- [x] 2.1 Add offline-only `0003_local_pilot_purge_restore.up.sql` and
      `0003_local_pilot_purge_restore.down.sql` with exact `0001+0002` predecessor validation,
      immutable minimal purge receipt, `deleting/1 -> deleted/1` terminal transition, irreversible
      epoch guards, and non-restorative downgrade refusal
- [x] 2.2 Add the externally bootstrapped fourth direct `LOGIN` maintenance role attestation:
      random plaintext password only in private `recovery-secrets`, no memberships/ownership/DML,
      and only database `CONNECT`, schema `USAGE`,
      `pa_local_pilot_apply_purge_watermark` `EXECUTE`
- [x] 2.3 Add only the exact-owner/fixed-search-path
      `pa_local_pilot_apply_purge_watermark` definer routine; bind its inputs to the exact watermark
      and purge-receipt fields, replay stop-use when restoring the exact pre-stop state, physically
      delete every household proof/turn row, set the household to `deleted/1`, and write/replay one
      purge receipt atomically
- [x] 2.4 Extend exact catalog/role/policy/function/ACL and migration-prefix attestation to
      `0001+0002+0003` without giving runtime, issuer, migrator, `PUBLIC`, or serving containers any
      maintenance privilege
- [x] 2.5 Add static and direct-PostgreSQL tests for wrong role/password/path/HBA, direct DML,
      receipt immutability, epoch rollback, exact ten-field replay/conflict, unexpected state, zero
      payload, and non-destructive down behavior

## 3. External watermark and encrypted cold archive
(`synthetic-local-pilot-purge-restore`)

- [x] 3.1 Implement the canonical private append-only watermark root, versioned authenticated
      hash-chain records, independent watermark key, exclusive atomic publication, fsync, and strict
      gap/rollback/tamper/extra-entry rejection
- [x] 3.2 Implement the private `recovery-secrets` root and network-none recovery image using only a
      PostgreSQL process fixed to `listen_addresses=''`, no TCP listener, a private Unix socket, and
      exact local `scram-sha-256` HBA for the direct maintenance login; prove ordinary API/Compose
      never mounts the credential
- [ ] 3.3 Implement clean serving-stack shutdown and a network-none read-only-volume cold-backup
      process that verifies volume/PG/catalog identity and never mounts runtime or recovery secrets
- [x] 3.4 Implement independent fresh archive-key generation, AEAD archive/manifest publication,
      separate canonical key target, exact completion marker, and wrong-key/tamper/truncation/link/
      source-drift failure tests
- [ ] 3.5 Implement exact archive/key expiry with inode/parent re-attestation, owned-byte clearing,
      fsync/absence checks, and a distinct `backup_expiry_incomplete` result that cannot change purge
      status

## 4. Crash-safe purge and quarantine restore
(`synthetic-local-pilot-purge-restore`)

- [x] 4.1 Implement deletion-watermark publication before purge,
      `pa_local_pilot_apply_purge_watermark` maintenance invocation, exact ten-field receipt
      validation, final purge-watermark publication, and same-receipt-field recovery for every
      known/uncertain boundary
- [ ] 4.2 Add deterministic failure injection before routine call, during payload deletion, around
      COMMIT result, and before final watermark publication; prove stop-use remains and resume commits
      at most one purge receipt
- [ ] 4.3 Restore the pre-stop encrypted archive only into a fresh labeled no-listener/no-network
      quarantine volume with strict archive path/type/owner/mode/size/link/extra-file validation
- [ ] 4.4 Replay the newer external deletion/purge watermark through the private-Unix-socket
      local-SCRAM maintenance role, purge restored proof/turn payload, reach `deleted/1`, and require
      exact epoch/catalog/ACL/receipt/zero-row attestation before a quarantine-complete marker can be
      published
- [ ] 4.5 Prove the ordinary synthetic launcher rejects unattested quarantine volumes and, only after
      exact promotion, old proof/session/turn paths and a new deletion ID remain denied while exact
      same-ID deletion receipt replay remains stable

## 5. Fresh destructive composition evidence
(`synthetic-local-pilot-purge-restore`)

- [ ] 5.1 Extend bootstrap/offline markers, recovery/image policies, supported launcher, resource
      labels, and secret/artifact inventories for exact `0001+0002+0003` without changing the
      three-service serving topology
- [ ] 5.2 Add a fresh Docker E2E covering fixed-fixture activity, pre-stop cold backup,
      final-business-state deletion, watermark, purge crash/resume, stale-backup quarantine restore,
      replay/purge attestation, post-restore negatives, and exact receipt replay
- [ ] 5.3 Scan database/archive/recovery/image/container/config/log output and deletion/purge receipts
      for plaintext, keys, credentials, proof/session material, IDs, timestamps, archive/watermark
      canaries, and prohibited metadata
- [ ] 5.4 Expire only the recorded archive/key and exactly clean invocation-owned serving/recovery
      containers, networks, primary/quarantine volumes, bundle, recovery-secrets, watermark and
      private targets before emitting `LOCAL_PILOT_PURGE_RESTORE_E2E_OK`
- [ ] 5.5 Add negative cleanup tests proving Compose down, Docker volume removal, archive unlink, key
      unlink, unknown targets, or broad cleanup cannot be reported as business purge/backup evidence

## 6. Verification, review, and release-state guard
(`synthetic-local-pilot-purge-restore`)

- [ ] 6.1 Run focused static/unit/PostgreSQL/socket/recovery tests, strict OpenSpec validation,
      formatting, typecheck, lint, build, and the full root gate using only fixed synthetic fixtures
- [ ] 6.2 Complete independent P0/P1 review of the maintenance LOGIN/HBA/ACL, definer routine, external
      watermark, archive crypto/publication, crash graph, quarantine promotion, disclosure scan, and
      destructive cleanup
- [x] 6.3 Update retention/security/operator/traceability documentation while keeping all retention
      durations TBD, all 14 real-data gates pending, and preflight false/false/false
- [x] 6.4 Confirm `prepare-local-real-text-pilot` tasks 2.4/3.3,
      `run-synthetic-only-local-pilot-shell` task 4.4, and Skill lifecycle tasks 6.6-6.8/7.5 remain
      unchecked because this checkpoint is not real-data or Skill evidence

> No task in this change approves a real-data tombstone, retention deadline, production backup
> custody/expiry, provider-side deletion, forensic media erasure, family consent, export, or release.

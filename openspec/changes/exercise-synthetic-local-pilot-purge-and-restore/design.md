## Context

The exact synthetic pilot now installs `0001+0002`, provisions one fixed household and spouse pair,
accepts only one public fixture, and commits husband-authorized stop-use as an irreversible
`deleting/1` transition. The deletion transaction revokes both members, fences proofs and turns,
and preserves a minimal immutable receipt. Its E2E intentionally destroys its synthetic Docker
volume only as harness cleanup; encrypted turn rows and keyed proof fingerprints remain present before
that cleanup, and no restorable backup is exercised.

A rollback-prone backup cannot be allowed to define current authority. The new checkpoint therefore
needs two independent durable views:

1. a business database/backup that may contain the old active household, members, proofs, and turns;
2. a canonical monotonic authority watermark, stored outside both PGDATA and every business backup,
   that records the later stop-use and purge epochs.

Restore remains offline until it has reconciled those views. This is still a single fixed public
synthetic fixture, not a production retention or disaster-recovery system.

## Goals / Non-Goals

**Goals:**

- Add exact offline-only `0003_local_pilot_purge_restore.up.sql` and
  `0003_local_pilot_purge_restore.down.sql` contracts for minimized purge receipt state and the
  single narrow `pa_local_pilot_apply_purge_watermark` capability.
- Physically delete every login-proof and private-turn row for the fixed stopped household while
  advancing it from `deleting/1` to terminal `deleted/1` and preserving revoked members, immutable
  deletion receipt, and a new immutable purge receipt.
- Create an encrypted cold backup before stop-use, then restore that rollback-prone backup into an
  isolated quarantine and reapply the external authority watermark before serving.
- Prove crash-safe/idempotent purge, backup tamper rejection, restore-without-reactivation, backup
  expiry evidence, disclosure minimization, and exact invocation-owned cleanup.
- Preserve all synthetic-only and real-data release-state boundaries.

**Non-Goals:**

- Approved retention/deletion deadlines, family consent, export, production backup scheduling,
  production KMS, forensic media sanitization, or real-data disaster-recovery objectives.
- Purge of application-schema data, object storage, queues, caches, indexes, providers, channels,
  Skills, or any field outside the exact five-table local-pilot catalog.
- Provider-side deletion, a reusable multi-household tombstone format, or approval of the identifiers
  retained by the fixed synthetic receipts.
- Any real-data gate closure, runnable real-text profile, new serving route, generic administrator
  SQL, or widened API/runtime credential.

## Decisions

### Exact `0003` up/down files extend only the isolated offline pilot history

`packages/db/pilot-migrations/0003_local_pilot_purge_restore.up.sql` is an exact successor to
`0002`; its paired down file is exactly
`packages/db/pilot-migrations/0003_local_pilot_purge_restore.down.sql`. The normal application
migration runner remains unable to discover the pilot directory. The offline migrator must verify the
complete `0001+0002` ledger, role/schema identifiers, stopped and active-compatible predecessor
catalog, and fixed external maintenance role before applying
`0003_local_pilot_purge_restore.up.sql`. Runtime startup requires `0001+0002+0003` exactly and
never applies or repairs it.

`0003_local_pilot_purge_restore.up.sql` adds one `local_pilot_purge_receipts` relation with an
exact one-per-household invariant and exactly these durable fields, in this order:

1. `purge_request_id`;
2. `household_id`;
3. `deletion_request_id`;
4. `requested_by_member_id`;
5. `stop_use_epoch`;
6. `purge_epoch`;
7. `watermark_sequence`;
8. `status`, fixed to `active_payload_purged`;
9. `stopped_at`;
10. `purged_at`.

The receipt contains no other field: no fixture text, ciphertext, request/reply fingerprint, proof
JTI fingerprint, cookie, bearer, CSRF value, archive path, archive/key digest, password, free-text
reason, IP, header, provider reference, or client timestamp. It is immutable. Household and member
transition guards permit only the purge routine's exact `deleting/1 -> deleted/1` transition and
continue to reject reactivation, version rollback, or stop-use/purge epoch rollback.

The business purge deletes all rows for the fixed household from
`local_pilot_login_proofs` and `local_pilot_turns`. It does not null columns, leave keyed payload
digests, or retain ciphertext as an audit record. In the same transaction it advances the household
to terminal `deleted/1` and deliberately preserves that household row, both revoked member rows, the
deletion receipt, and the purge receipt so a restored or restarted process has an authoritative
stop-use/purge tombstone. Those code-owned synthetic fields are not an approved real-data tombstone
policy.

`0003_local_pilot_purge_restore.down.sql` is not a restore or purge operation. It joins the exact
migration advisory-lock domain and refuses downgrade after a purge receipt, `deleted/1`, or any
irreversible purge evidence exists. It never recreates proof/turn rows, removes deletion evidence, or
lowers an authority epoch.

### A fourth direct LOGIN role is isolated to network-none recovery

The maintenance identity is an externally bootstrapped fourth direct PostgreSQL `LOGIN` service
role, separate from migrator, issuer, and runtime. It is non-superuser, non-owner,
non-`BYPASSRLS`, `NOINHERIT`, cannot create databases/roles or replicate, belongs to no role, and
owns no object. Its only explicit privileges are:

- `CONNECT` to the exact pilot database;
- `USAGE` on the exact pilot schema;
- `EXECUTE` on the one reviewed `pa_local_pilot_apply_purge_watermark` definer routine.

It has no table, sequence, generic function, DDL, temporary-table, role-setting, or direct DML
privilege. `PUBLIC`, migrator, issuer, runtime, and every other direct role lack routine
`EXECUTE`. The routine checks its fixed owner, exact direct maintenance `session_user`, absence of
`SET ROLE`, exact argument types, and `search_path=pg_catalog` with fully qualified relations.

The role's random plaintext password is generated outside PostgreSQL and exists only as an
app-owned `0400` file under the canonical private `recovery-secrets` root. PGDATA necessarily
contains the PostgreSQL SCRAM verifier, but neither PGDATA nor the encrypted business archive contains
the plaintext password or `recovery-secrets`. The ordinary API and serving Compose never mount that
root and their HBA has no maintenance path.

Only the one-shot recovery image may read the password. It runs with Docker networking disabled,
starts PostgreSQL with `listen_addresses=''`, creates a private Unix socket, and supplies an exact
local `scram-sha-256` HBA rule for the direct maintenance identity. It may not use trust, peer,
password-in-command-line, `.pgpass` publication, TCP, DNS, or a superuser database session for purge
or replay. The image clears owned password bytes and removes its socket/HBA/temp files before exit.

This boundary limits the supported tool, not a malicious operating-system user or PostgreSQL
superuser. Such an actor remains outside the local synthetic threat model and cannot be represented as
least-privilege real-data evidence.

### The authority watermark is canonical, append-only, and outside rollback

The monotonic watermark lives in a canonical private directory that is a sibling of, not a child of,
the business archive, archive-key root, runtime bundle, PGDATA, or restored volume. It is never
included in a cold backup. The directory and files are owned by the effective recovery user, reject
links and extra entries, and use exact private modes.

Published watermark records form a versioned canonical sequence. Every record contains only:

- profile/version and monotonically increasing sequence;
- predecessor record digest and authenticated chain value;
- exact schema plus `0001+0002+0003` migration digests;
- `household_id`, `deletion_request_id`, `requested_by_member_id`, `stop_use_epoch`, and
  `stopped_at` from the exact immutable deletion receipt;
- for a completed purge, `purge_request_id`, `purge_epoch`, `watermark_sequence`, fixed
  `status=active_payload_purged`, and `purged_at`, producing exactly the same ten fields as the
  immutable purge receipt.

The chain is authenticated with a fresh watermark key that is purpose-separated from the archive key
and every PAF2/proof/request/session/TLS/database credential. A new record is written to an exclusive
temporary inode, synced, validated byte-for-byte, atomically published under the next sequence name,
and followed by a directory sync. Published records are never rewritten, truncated, reordered, or
deleted during the workflow. A partial unpublished file is not authority and is removed only by
recorded inode identity.

The first record durably mirrors the committed deletion receipt before payload purge begins. A second
record mirrors the committed purge receipt. On recovery:

- deletion watermark present, purge absent: rerun the idempotent database routine;
- database purge receipt present, final watermark absent: re-attest the exact receipt and append the
  missing final record;
- watermark/database mismatch, gap, rollback, invalid MAC, extra record, or unknown version: stop
  without serving or cleanup that could erase evidence.

Watermark cleanup at the very end of the destructive synthetic E2E is invocation cleanup only. A
future real system would require independently managed durable custody and an approved
non-reidentifying record policy.

### The backup is cold, encrypted, exact, and intentionally stale

The E2E installs `0003_local_pilot_purge_restore.up.sql`, provisions the public fixture, consumes the
intended proofs, and persists both spouse turns before backup. It then cleanly stops ingress, API, and
PostgreSQL and attests that no serving container or database process remains. A one-shot network-none
backup process mounts the exact nonce-bound source volume read-only and creates one versioned cold
archive.

The backup process validates the volume marker, PostgreSQL major version, clean-shutdown state,
expected database identity, file types, ownership, and absence of links/device nodes before reading.
It does not mount runtime secrets or `recovery-secrets`. The plaintext archive is never published.
A fresh random archive key, independent of every other key, AEAD-protects the archive with the exact
manifest as AAD. The published manifest contains only format/profile, source-volume receipt,
`0001+0002+0003` digests, creation time, encrypted byte count, nonce/algorithm identifier, and
ciphertext digest; it contains no secret or payload value.

Archive, manifest, and key are placed under distinct canonical initially absent targets. The key is
not embedded in the archive or manifest. Publication uses exclusive files, no-follow opens, bounded
sizes, inode/metadata rechecks, fsync, and an exact completion marker. Wrong key, ciphertext or
manifest tamper, truncation, extra files, symlink/hardlink substitution, source drift, or an
incomplete marker fails before any restore write.

This backup intentionally captures `active/0` authority and proof/turn rows before stop-use. It is
therefore unsafe to serve directly and exists specifically to exercise rollback reconciliation.

### `pa_local_pilot_apply_purge_watermark` owns stop-use replay and payload purge

The maintenance role can call only the exact
`pa_local_pilot_apply_purge_watermark` routine. Its arguments bind the canonical watermark to the
exact purge-receipt fields `purge_request_id`, `household_id`, `deletion_request_id`,
`requested_by_member_id`, `stop_use_epoch`, `purge_epoch`, `watermark_sequence`, fixed
`status=active_payload_purged`, `stopped_at`, and `purged_at`; no body, archive path, key,
reason, arbitrary table, SQL fragment, alternate deletion field, or operator-selected field is
accepted.

The routine takes the same fixed household-then-sorted-members lock order as proof, turn, and
deletion. It then locks the rows named by `deletion_request_id` and `purge_request_id`. It supports
exactly two safe starting states:

1. the current database is already `deleting/1`, both members are revoked, and its immutable
   deletion receipt exactly matches the deletion watermark;
2. a quarantined pre-stop backup is `active/0` with the exact fixed active spouse pair and no
   deletion/purge receipt, in which case the routine reproduces the watermark's deletion receipt,
   advances to `deleting/1`, and revokes both members before touching payload rows.

Any partial, newer, mismatched, foreign, or unexpected state fails atomically. After stop-use is
established, the same transaction deletes every household proof and turn row, verifies zero remain,
advances the household to terminal `deleted/1`, inserts the immutable purge receipt with exactly the
ten fields above, and returns only that exact projection. Exact same watermark and receipt-field replay
returns the existing receipt; any different field is a fixed conflict.

The first external deletion-watermark record must be synced before invoking the routine. Success is
not reported until the database commit is known and the final purge-watermark record has been synced.
Immediately before the first routine call, the recovery orchestrator freezes one canonical
millisecond-precision `purged_at` from its local system clock, rejects a future or pre-stop value, and
passes that value into the routine. The same authenticated value is reused for every retry and stale
backup restore; PostgreSQL does not generate a replacement completion time. The final watermark is
published only after the database has committed that exact value.
If connection loss makes commit uncertain, the process destroys the physical connection and resolves
only by reattesting the database with the same exact ten receipt fields; it never changes any of those
fields or deletes unrelated rows.

Purge progress is a fixed state/code projection, not a user-visible duration promise. Because every
real retention deadline remains TBD, tests use bounded harness deadlines only and may not describe
them as an approved deletion service level.

### Restore is quarantined until replay and attestation complete

Restore always targets a fresh, canonical, initially absent quarantine volume with invocation-bound
labels. The ordinary Compose, ingress, API, runtime secrets, host ports, and application networks
remain absent. A network-none recovery process validates and decrypts the archive into the empty
volume with path traversal, link, device, ownership, mode, size, and extra-file rejection.

PostgreSQL starts only inside that network-none recovery process with `listen_addresses=''`, no TCP
listener, and a private Unix socket. Before invoking maintenance, recovery attests the restored
database is exactly the expected
`0001+0002+0003` pre-stop snapshot and confirms that the external watermark chain is newer than its
authority state. It authenticates the direct maintenance role over that Unix socket with the exact
local SCRAM HBA rule and invokes `pa_local_pilot_apply_purge_watermark`. The restored active
household first re-enters stop-use and then reaches terminal `deleted/1`, proofs/turns are purged,
and the deletion and purge receipts are recreated from the external watermark.

Promotion remains impossible until a final attestation proves:

- exact database/schema/direct-role identity and full catalog/ACL inventory;
- watermark chain and database stop-use/purge epochs are equal;
- household is terminal `deleted/1`, both exact members are revoked, and versions did not roll back;
- deletion and purge receipts exactly match the watermark;
- proof and turn row counts are zero for the household and no unexpected household exists;
- temporary recovery HBA/socket/secret files and recovery process are absent.

Only then may a receipt-bound marker allow the normal synthetic launcher to attach the restored
volume. The post-promotion check may expose technical readiness but must prove every old proof,
session, turn read/write, and new deletion ID remains denied; exact same-ID deletion receipt replay is
the only allowed household business result. No automated promotion is a real-data rollout mechanism.

### Backup expiry and cleanup are separate from business purge

After restore evidence is complete, an exact expiry command validates the recorded archive, manifest,
completion marker, and archive-key inode identities. It clears owned key bytes, removes only those
invocation-owned files, fsyncs their private parent directories, and proves the exact targets absent.
Failure leaves a fixed `backup_expiry_incomplete` result and does not claim purge success or remove
the external watermark.

Filesystem unlink and ephemeral-key destruction in this controlled synthetic directory do not prove
forensic erasure, cloud-copy expiry, KMS destruction, backup rotation, or an approved deadline. The
business database purge receipt cannot be derived from archive cleanup, and Docker volume cleanup
cannot substitute for either operation.

### Fresh E2E and review are part of the checkpoint

The destructive fresh Docker E2E must:

1. refuse every pre-existing fixed or target resource and create a fresh `0001+0002+0003` volume,
   runtime bundle, recovery-secrets root, watermark root, archive/key targets, and quarantine target;
2. exercise the existing TLS/auth/PAF2/private-turn path using only the fixed public fixture;
3. stop the serving stack and publish the encrypted pre-stop cold backup;
4. restart the exact serving stack and make deletion its final business-state transition;
5. stop serving, append the deletion watermark, inject a recoverable purge interruption, and prove
   idempotent resume to the exact database receipt plus final watermark;
6. restore the stale backup into no-listener quarantine, replay stop-use/purge, and pass epoch/catalog/
   zero-payload attestation before any promotion;
7. after permitted promotion, prove old proof/session/turn authority remains denied and exact deletion
   receipt replay remains stable;
8. scan database, archive metadata, recovery output, image/container/config/log artifacts, receipts,
   watermark values, keys, credentials, IDs, timestamps, and fixture text with fixed canaries;
9. expire the recorded archive/key, bring down only invocation-owned services, and exactly remove the
   recorded primary/quarantine volumes, networks, bundles, recovery-secrets, watermark, and private
   targets.

Only after every absence check succeeds may the process print
`LOCAL_PILOT_PURGE_RESTORE_E2E_OK`. Any ambiguity, cleanup mismatch, or unaudited artifact fails
closed. E2E cleanup occurs only after stopped/purged/restored evidence is collected and never counts as
the payload purge or backup-expiry assertion.

### Release state does not change

This checkpoint covers one fixed public fixture, two PostgreSQL payload tables, one local encrypted
archive, one ephemeral recovery credential, and one invocation-owned watermark. It does not cover an
approved field inventory, real tombstone policy, production secret custody, application data, object
storage, derived indexes, providers, queues, outbound effects, scheduled retention, off-host backups,
or operational reviewers.

All 14 real-data gates therefore remain `pending`, including `deletion_stop_use`,
`physical_purge`, and `backup_restore`. Preflight remains
`ready=false`, `runnable=false`, `acceptsFamilyData=false`. The unfinished real-pilot and Skill
retention/restore tasks remain unchecked.

## Component Boundaries and Message Flow

```text
serving stack (fixed synthetic only)
  -> stop serving
  -> network-none cold-backup image
       -> read-only source volume
       -> encrypted archive + separate archive key

deletion commit
  -> stop serving
  -> append external deletion watermark
  -> network-none recovery image
       -> listen_addresses='' + private Unix socket + local SCRAM maintenance LOGIN
       -> pa_local_pilot_apply_purge_watermark SECURITY DEFINER routine
       -> proof/turn DELETE + deleted/1 + immutable purge receipt
  -> append external purge watermark

pre-stop archive
  -> fresh quarantine volume, no listener/network
  -> validate external watermark
  -> listen_addresses='' + private Unix socket + local SCRAM maintenance LOGIN
  -> pa_local_pilot_apply_purge_watermark
  -> epoch/catalog/zero-payload attestation
  -> optional synthetic-only promotion and post-restore denial checks
```

Archive key, watermark key, recovery password, runtime secrets, and PGDATA remain distinct artifact
roots. No serving container receives the first three.

## Security and Privacy

- Direct maintenance login and exact local SCRAM prove the real service-role ACL boundary; no
  `SET SESSION AUTHORIZATION`, owner session, trust HBA, or generic superuser mutation is accepted as
  maintenance evidence.
- The definer routine has a fixed owner/session/search-path/input/catalog contract and no dynamic SQL.
- Backup plaintext is never published; archive and watermark authentication keys are independent and
  excluded from PGDATA and each other's artifacts.
- Restored stale authority exists only in a network-none, no-listener quarantine and is purged before
  any serving process can observe it.
- Proof fingerprints and ciphertext are deleted rather than retained in logs, receipts, watermarks,
  or backup-expiry evidence.
- Receipt/watermark identifiers are safe only because the exact fixture fields are public and
  synthetic. This design does not approve those fields as real-data tombstones.

## Failure Handling

- A backup failure publishes no completion marker and never modifies the read-only source volume.
- A missing, stale, tampered, gapped, or rollbacked watermark stops purge/restore without serving.
- A purge failure leaves stop-use intact; recovery with the same exact ten receipt fields either
  commits once or returns the exact existing receipt.
- A restore failure leaves the quarantine volume unpromotable and preserves evidence until its exact
  identity can be reviewed.
- Archive/key expiry failure is reported separately and cannot change database purge status.
- Any unknown artifact/resource identity blocks automatic cleanup rather than widening deletion.

## Deployment and Migration Strategy

There is no family-data deployment. The supported sequence is fresh synthetic initialization,
offline `0003_local_pilot_purge_restore.up.sql` installation, fixture exercise, cold backup,
stop-use, offline purge, quarantine restore, attestation, synthetic-only denial checks, and exact
cleanup. Every credential and resource is new for one invocation.

Runtime never gains maintenance credentials or a maintenance HBA rule. The recovery image is not a
long-running fourth service and joins no Compose network. A later real-data design must replace the
ephemeral local roots with reviewed independent custody, retention schedules, media semantics,
monitoring/escalation, and release evidence rather than promoting this harness.

## Alternatives Considered

- **Treat Docker volume removal as purge:** rejected because it conflates harness cleanup with
  business deletion and cannot exercise restart/restore invariants.
- **Take only a post-purge backup:** rejected because it avoids the dangerous rollback case where old
  active authority exists in backup.
- **Trust the deletion epoch inside the backup:** rejected because that value rolls back with the
  business data.
- **Give migrator/runtime a purge method:** rejected because it widens online authority and makes
  accidental payload deletion reachable from serving code.
- **Use a recovery superuser or trust HBA:** rejected as supported evidence because it bypasses the
  fourth direct role's least-privilege ACL and SCRAM boundary.
- **Delete household/member/receipts:** rejected for this checkpoint because durable stop-use replay
  and post-restore attestation require a minimum tombstone; a real tombstone policy remains unapproved.
- **Call filesystem unlink secure erasure:** rejected because storage-medium and replicated-backup
  guarantees are outside this local harness.

## Risks / Trade-offs

- The external watermark is only invocation-durable and later destroyed by the E2E. It proves the
  rollback protocol, not production custody or retention.
- A physical cold archive contains PostgreSQL password verifiers and all pre-stop synthetic payload
  rows. Encryption, private paths, bounded lifetime, disclosure scans, and exact cleanup are mandatory.
- The maintenance role's raw password is outside PGDATA, but its SCRAM verifier is necessarily stored
  by PostgreSQL and copied in a physical backup. Documentation must not claim otherwise.
- Retained fixed IDs and receipt timestamps would be reidentifying in a real household. They are
  acceptable here only because all retained identifier fields are code-owned public fixtures.
- An operating-system or database superuser can bypass the supported boundary. This local checkpoint
  does not solve privileged-infrastructure trust.

## Open Questions

- What approved, independently durable monotonic ledger and non-reidentifying tombstone format will a
  future real-data deployment use?
- Which production backup technology, encryption custody, copy inventory, expiry mechanism, and
  forensic media guarantees will satisfy the real `backup_restore` and `physical_purge` gates?
- What approved per-category deletion deadlines, retry budgets, escalation owners, and restore
  objectives will replace the synthetic harness deadlines?

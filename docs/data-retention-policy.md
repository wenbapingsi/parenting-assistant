# Family data retention policy

Status: draft — family and legal/privacy confirmation required before any production real data.

The default and future production local real-text pilot is **preflight-only**. No duration below is
approved for that composition, the retained Docker application profile remains synthetic-only by
default, and it may not accept real family text while any value is TBD. Running
`npm run pilot:preflight` inventories the blockers but cannot approve or activate that profile.

The separate [supervised local real-text Alpha](runbooks/local-real-text-alpha.md) is a narrow,
non-production exception. It may accept one household's text only after both adults explicitly consent
and a human operator reviews the exact provider/model/region/retention projection for that run. The
operator must also accept the Alpha's currently documented lack of automated retention, purge,
backup-expiry, and recovery workflows. This exception remains `productionReady=false`; it neither
completes the gates below nor approves the default, retained synthetic, or future production
composition for real data.

The system supports category-specific retention and immediate stop-use semantics, but no production duration is approved yet. The following values must be agreed and dated:

| Category                       | Active retention | Delete deadline | Backup rotation | Exported by default |
| ------------------------------ | ---------------- | --------------- | --------------- | ------------------- |
| Raw private conversation       | TBD              | TBD             | TBD             | no                  |
| Downloaded channel media       | TBD              | TBD             | TBD             | no                  |
| Immutable source documents     | TBD              | TBD             | TBD             | with authorization  |
| Parsed/OCR derivatives         | TBD              | TBD             | TBD             | with source         |
| Confirmed child facts/versions | TBD              | TBD             | TBD             | yes                 |
| Private member memory          | TBD              | TBD             | TBD             | owner only          |
| Knowledge and review history   | TBD              | TBD             | TBD             | yes                 |
| Safety/audit events            | TBD              | TBD             | TBD             | redacted            |
| Export bundles                 | short-lived, TBD | TBD             | not backed up   | n/a                 |

Deletion must immediately exclude affected data from normal reads, context assembly, retrieval, reminders, and provider calls. Physical removal and backup expiry must then complete within the agreed deadline. A restore must not reactivate revoked members, deleted memory, cancelled reminders, or outbound sending.

## Local real-text pilot retention gates

The pilot cannot open until all four independently reviewed retention/deletion controls are bound to
the exact candidate composition:

- `retention_approval`: husband and wife approve dated category durations, export scope, deletion
  deadlines, and backup rotation; applicable TBDs above are replaced.
- `deletion_stop_use`: deletion confirmation atomically makes the household unavailable to sessions,
  normal reads, Agent context, queued work claims, provider calls, and outbound dispatch before
  success is returned. An asynchronous purge must never reactivate access.
- `physical_purge`: active stores and derived indexes are removed within the approved deadline with
  non-sensitive progress, retry, and failure escalation.
- `backup_restore`: backup expiry is evidenced, and a restore drill proves deleted/revoked state,
  cancelled work, and outbound disablement remain in force.

These are separate gates. Immediate stop-use does not prove physical purge or backup expiry, and a
repository-level unit test does not prove composition-wide behavior under concurrent work. Until the
four gates and the remaining pilot preflight gates are independently closed, the approved active
retention for real family data in the default or production pilot is **none because collection is
prohibited**. The supervised Alpha exception above is governed only by its explicit runbook and human
decisions; it does not change this gate result. See the
[pilot preflight runbook](runbooks/real-data-pilot-preflight.md).

The fixed-synthetic local-pilot source checkpoint now pins the exact ordered `0001` + `0002` +
`0003` history. `0002_local_pilot_deletion_stop_use` installs the immutable, body-free deletion
receipt and stop-use transaction. The offline-only `0003_local_pilot_purge_restore` adds a fourth,
routine-only maintenance login and an immutable ten-field purge receipt. For the one fixed public
household, its definer routine replays stop-use when necessary, physically removes all proof/turn
rows, advances the household to terminal `deleted/1`, and preserves revoked members plus both
receipts. A rollback-independent authenticated watermark records deletion before the routine and
purge after commit; uncertain commit handling reattests the same frozen receipt fields.

The source also contains strict AEAD archive publication/verification, a five-root binding over the
source/archive/archive-key/watermark/quarantine identities, private root-binding context for the HMAC
watermark chain, and a network-none/no-listener recovery image boundary. These are **synthetic-only
implementation components**, not closure of `deletion_stop_use`, `physical_purge`, or
`backup_restore`. Filesystem-level cold-backup and quarantine-restore cores now exist, but the
recovery bridge remains intentionally fail-closed. The supported Docker-integrated
stop/backup/restore runner, real socket/volume attestation, promotion, archive expiry tied to exact
restore evidence, full destructive composition, and final disclosure/cleanup scan are still
incomplete. There is no generally approved retention/deletion deadline, family consent, export
workflow, or real queue/provider/channel composition for the default or production pilot. Per-run
human decisions for the supervised Alpha do not close those gates. All 14 default real-data gates
therefore remain `pending`, and preflight remains `ready: false`, `runnable: false`, and
`acceptsFamilyData: false`.

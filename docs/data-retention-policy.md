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

Within that supervised Alpha only, ASQ-3 and `child-health-exam/v1` sources plus spouse-reviewed
structured reports are
encrypted in the dedicated local PostgreSQL database under the same unresolved household retention
decision. OCR execution does not create a retained derivative: raw recognized text, word lists,
confidence/location evidence, rendered PDF pages, and field-candidate responses remain request-local
and are not written to the database, browser storage, cache, logs, or telemetry. Saving after OCR
persists only the ordinary source plus the user's fully reviewed report fields. The default macOS
Vision OCR keeps the source file and rendered PDF pages on the machine, but that guarantee applies only
to recognition. When a user explicitly requests semantic classification and fuzzy field matching,
bounded recognized lines are sent to the currently selected, family-data-approved cloud generation
provider after a separate per-request acknowledgement. Raw prompts and raw model responses remain
transient locally, while any provider-side processing or retention is governed by the reviewed
`none`/`contractual` choice and the provider's actual account/region terms. Optional Alibaba Cloud image
OCR is another, independent per-request source-byte disclosure with its own approval; cloud OCR and
cloud semantic analysis may therefore involve two separate provider boundaries. Neither boundary
falls back to another provider automatically. This Alpha behavior does not resolve the production
`Parsed/OCR derivatives` row below.

The optional `qwen-document-ocr` path creates a third, capability-scoped boundary: after a fresh
per-request acknowledgement it sends one admitted JPEG/PNG image or PDF—not merely recognized text—to
Qwen3.5-OCR. It reuses the existing owner-only Qwen credential, retention choice, and
`approvedForFamilyData` review without adding a second parser approval, while document-parser selection
remains independent from chat and the legacy OCR provider. The
image composition does not upload images larger than 7 MiB. The PDF composition accepts only the
existing report limit of 8 MiB and sends the original bytes directly in a fixed-name
`input_file.file_data` data URL with `store:false`; it does not send the user filename or create a
rendered page, OSS object, public URL, provider file resource, or local temporary file. `store:false`
does not itself prove provider-side zero retention. A parser
failure may run the local Vision fallback in the same request, but never sends
the source to another cloud or automatically sends fallback OCR text to the chat model. Raw parser
requests/responses, PDF data URLs, bounded auxiliary `processed_text` (which may be fenced KIE text
rather than full-document OCR), extracted values, the returned
provider-attested evidence corpus and local row reconstruction remain transient; only a
later, fully reviewed ordinary ASQ-3 draft save persists the source and user-approved fields. The
legacy health-exam preview does not directly select Qwen, but the phase-B2 unified intake may use the
currently selected Qwen parser to classify either registered schema in one request. Any
provider-side processing or retention still follows the exact reviewed Model Studio account, region,
and contractual terms. This supervised exception does not resolve the production retention table.

The local `docling-serve` RawDocument path is composed only into the supervised Alpha's ASQ-3 and
`child-health-exam/v1` preview actions. The husband/admin may independently select `docling_local` for
ASQ; the health page selects its parser per preview. Applying or displaying a parser choice does not
read or parse a source. On a later explicit recognition request, the adapter sends one
admitted inline PDF/JPEG/PNG under a fixed non-user filename to the numeric-loopback sidecar and
normalizes the response to request-local `RawDocument v1`. Source bytes cross the browser/Node and
Node/Docling process boundaries but remain on the same supervised machine. The pinned sidecar has no
host report volume, product/database/provider credential, or artifact store; its scratch and cache are
request-local tmpfs. Its dedicated bridge is not an outbound firewall, so local-only processing also
depends on the fixed disabling of remote/plugin/custom paths and absence of a remote source URL.
Runtime image acquisition is an explicit operator setup action, while a report request does not
install, pull, download a model, discover a plugin, or fetch a remote document.

Docling request/response bodies, recognized text, tables, locations, RawDocument, app-internal bridge
evidence, local OCR fallback output, semantic prompts/responses, temporary service files, filenames,
paths, digests, and raw diagnostics remain transient and must not enter PostgreSQL, browser storage,
cache APIs, application/sidecar access logs, metrics, traces, or public errors. If the user separately
saves an ASQ-3 or health-exam draft after source comparison, only the ordinary encrypted original and
corrected business fields are retained under the unresolved household source/fact policy; no parsing
derivative is added. A health-exam preview still creates no durable data by itself. Saving requires a
separate source-review acknowledgement; drafts and deactivated records remain excluded from assistant
context. If semantic classification/matching is available, bounded recognized evidence reaches the
currently selected approved cloud generation provider only after a separate per-request
acknowledgement; the Docling source itself is not included. Docling failure invokes only one local OCR
fallback and never escalates the source to a cloud parser. A generation request may read the latest
active confirmed health record only when the local Alpha experiment switch enables health answers and
the current text is classified as a health intent. `alpha:web` now defaults this local-only switch to
enabled; the operator may explicitly disable it at startup. Ordinary requests still do not read the
health repository. A permitted health request exposes only exam date, age, height, weight,
optional head circumference and optional tooth count. The exact exam ID, version and whether the
generation path used it are retained only inside the encrypted turn request envelope; the Web UI
receives a redacted ID/version/disclosure projection. It never exposes the source, filename, printed
assessment, follow-up date, IDs inside provider context, drafts, inactive records, RawDocument or OCR
evidence. This narrow supervised
exception still does not resolve the `Parsed/OCR derivatives` row below or approve production OCR. On
2026-09-11, the actual pinned sidecar processed only the generated in-memory non-PII canary;
the content-free result recorded provider version `1.10.0`, 2,590 source bytes, one page, three text
elements, 48 text characters, and zero tables. No family document was used, so family-document
execution and its quality remain unclaimed.

The phase-B2 unified intake endpoint does not add a retained server-side derivative. One admitted
source is parsed once, and both registered schema adapters reuse the same request-local evidence.
Normalized field suggestions and at most three bounded evidence lines per field are returned to the
authenticated same-origin Web UI solely for human review. They remain in page memory and are cleared
on refresh, logout, account switch, or page close; they are not written to PostgreSQL, browser
persistent storage, cache, logs, or telemetry. Opening the target form only fills empty fields and
does not save. A user may explicitly download a `local-document-intake-feedback/v1` JSON file with
schema ID, suggested/final values, accept/modify/reject choices, and evidence text; it excludes the
source binary and is not uploaded or automatically retained by the application. The downloaded file
is an operator-controlled local export containing family-derived text and must be protected or
deleted under the same unresolved household decision.

Basic-profile interests and routine notes are now retained as dated profile revisions under the same
`Confirmed child facts/versions` category. New protected envelope v2 payloads add `observedAt`; legacy
four-field envelopes are not rewritten and receive an in-memory observation date from their original
confirmation/update timestamp. The Web exposes only the newest ten revisions, while older encrypted
revisions remain retained until the existing household purge. A provider request receives only the
latest active confirmed observation's date, derived observation age, interests, and routine—not the
older timeline, birth date, draft, or lifecycle metadata.

Stable identity and dated observations have separate post-creation mutation contracts but retain one
combined encrypted immutable revision for exact version provenance. The identity contract preserves
the current observation; the observation contract preserves nickname and birth date. This separation
does not create a new retention category or an additional plaintext copy.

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

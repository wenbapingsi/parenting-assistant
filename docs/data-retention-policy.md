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

The API emits an access summary containing the server-generated request ID, HTTP method, route
template, status code, elapsed milliseconds and an optional public error code. The foreground
service writes these records to standard output. The managed local Alpha appends them to its
private `web.log`. The log viewer displays a bounded tail of that file.

Existing-member Web accounts keep a SHA-256 digest of their current random recovery code, the
registered passkey public key and device session digests. Migration 0027 records the time of the
most recent account recovery or code replacement. Successful account recovery replaces the old
passkey, recovery digest and all passkey sessions in a single transaction. Reissuing a code after
a fresh passkey check preserves the credential and sessions. The cleartext code is shown once
for offline storage. Household purge removes the account-bound data. See the
[account recovery procedure](runbooks/local-real-text-alpha.md#用恢复码找回账号).

**F9 reminder subscriptions and attempts (0034–0035).** Notification consent is separate from report processing consent. A subscription stores an encrypted routing token and a purpose-scoped keyed fingerprint for the active binding. Revocation clears the routing material and leaves minimal invalidation coordinates for outstanding attempts. The queue stores the original lease binding, the dispatch start time and a bounded outcome with the job attempt. An unresolved attempt is retained for reconciliation. Household purge removes the subscription and its jobs and attempts. The offline mock receives a fixed generic alert. Report contents, account details and device tokens are excluded from logs and notification payloads. A restored subscription may resume only from a verified cutoff with its keys and revocations. See the [F9 design](adr/0008-postgres-background-jobs.md#f9-报告待核对提醒).

**F4 retention approved in PR #66.** For a member who explicitly chooses background prefill, ADR-0007 sets a 24-hour review window from upload confirmation for the unfiled report original and encrypted suggested field values with optional page numbers. The intake service enforces the window on originals and retains cleanup records until the versions are reconciled. Filing a reviewed draft transfers the exact original to the existing report lifecycle and clears the encrypted suggestions. The receipt retains the reserved report ID and saved-input fingerprint for idempotent retries. Cancellation, expiry and household purge revoke access and schedule physical cleanup. Full OCR text stays transient. The existing request-local preview policy below continues to apply to ordinary previews. [F4 design](adr/0007-object-storage-and-provider-credentials.md#后续直传阶段-3)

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

Migration 0028 adds a private registry for a report’s exact encrypted object version. An upgrade leaves the registry empty. Default Web uploads keep their original bytes in PostgreSQL. An explicitly configured private socket enables object writes. The paired backup contains the dedicated household database and its encrypted report objects, including pending uploads. A restore stays offline. A v2 backup supports replay up to an independently captured authoritative checkpoint. Replay removes deleted report incarnations and abandoned uploads, or applies the recorded household purge. The optional offline assessment rechecks the cutoff and recovered report records against the current authority. It validates the planned provider environment and an empty or current external vault. Receipts contain no raw keys or vault digest. Operators preserve the freeze and review other application state before serving traffic. Migration 0029 adds opt-in repository object writes. Pending uploads retain encrypted retry bytes until publication or abandonment. Replacing a source, deleting a report, or purging its household releases its exact object version for asynchronous deletion. Pair database backups with immutable object copies and replay subsequent deletions before restoring access. For a registered synthetic report, the database retains the reference and blocks direct source replacement and report deletion until an object cleanup workflow is available. The existing cold backup covers PostgreSQL data; a future switch to object storage also requires a backup of the referenced object versions. [Storage and recovery design](adr/0007-object-storage-and-provider-credentials.md)

An offline knowledge transfer retains the catalog and the originals it still references at capture time. An encrypted index preserves superseded versions and withdrawal records. Versions that already released their originals retain metadata only. A restored working directory contains the private readable source files again. Protect it and any interrupted restore staging directory accordingly. Migration 0030 records version metadata in private PostgreSQL tables and retains the exact ciphertext blocks in an independently bound directory. Releasing the last version reference queues those exact blocks for cleanup in the same transaction. Physical removal requires a separate consumer. Retain the keys and object directory with the matching database state. A report-only backup cannot cover a populated knowledge catalog. Later withdrawals require a current transfer before cutover. [Knowledge transfer runbook](runbooks/knowledge-catalog-transfer.md)

The supervised Alpha lets the authenticated wife/family steward permanently delete one selected,
unlinked ASQ-3 or health-exam report at its exact current version. The two type-specific operations
remove the selected row's structured envelope, protected source container, source metadata/fingerprint,
and lifecycle provenance together from the active PostgreSQL table. The deleted report also becomes
unavailable to its history/measurement view, source download, and future ASQ binding or
latest-health-context lookup. A parent with an active correction draft, or any predecessor/successor in
a confirmed correction lineage, cannot be deleted through this single-report operation. This phase has
no whole-lineage delete, and deleting a current correction must never resurrect a corrected predecessor.
These actions are distinct from discard/deactivate, which retain history. They do not erase PostgreSQL
WAL, filesystem snapshots, backups, prior downloads/exports, or old encrypted conversation provenance,
and they are not evidence for the production `physical_purge` or `backup_restore` gates. Neither ASQ nor
health records are indexed into AnythingLLM/RAGFlow, so these operations do not issue an external
knowledge-engine delete.

C3.1/C3.1B knowledge sources have a separate public-content retention boundary. An admitted PDF, Markdown or
text original and its source/version metadata are stored in a private local catalog next to, but not
inside, the Alpha provider vault. These files are intentionally not encrypted because the feature accepts
only public or explicitly authorized non-family material; directories remain owner-only (`0700`) and files
owner-readable/writable (`0600`). The catalog upgrades atomically from v1 to v2 and records a permanent
`governanceEnabled` flag, exact record revisions, business lifecycle, synchronization/cleanup state and the
existing precise engine binding. After local revision and read-only Workspace preflight, the first managed
publication persists a `publish_pending` fence before any remote mutation; governance then never turns off.
An existing v1 catalog with a published/superseded engine mapping upgrades directly with governance
enabled. No current published version means new retrieval returns zero managed candidates
rather than falling back to manual or unknown AnythingLLM documents. Existing encrypted turns retain their
recorded source note and are not rewritten.

An admin may permanently delete only an ordinary draft that has never crossed the publication fence at its
exact revision. A `publish_pending` draft is retained for identity-stable reconciliation and cannot be
deleted or silently retargeted. The ordinary catalog entry is removed
first; its content-addressed original is unlinked only when no remaining version references the same object.
Startup orphan collection is limited to ordinary, single-link files inside the owned object directory and
does not follow symbolic links. Draft deletion never calls AnythingLLM, and the same `sourceKey +
versionLabel` may then be created again. A published or superseded version instead enters `withdrawn` and
stops participating in new retrieval before any provider mutation. The product then checks the saved exact
binding, detaches that one document from its original Workspace, permanently removes it from AnythingLLM,
and verifies both terminal conditions. Only after verified cleanup may the local original be reclaimed when
its reference count reaches zero.

Timeout, authentication failure, invalid or ambiguous inventory, or an unverifiable terminal state leaves
the record withdrawn in `cleanup_pending` or `cleanup_failed`. An admin may retry using only the persisted
exact mapping; a strictly verified already-absent document is idempotent success. The product never deletes
multiple matches, same-name mismatches, unrelated/manual documents, or historical orphans it cannot map
uniquely. A unique managed-title/filename-prefix candidate may be adopted only by rebuild recovery, never by
destructive cleanup. Current published versions may also be checked and rebuilt from a size/SHA-256-verified local
original; rebuild reuses a unique managed document or uploads a replacement and does not create a product
version. Wife access is read/download-only; all lifecycle mutations require the active admin, CSRF, exact
revision and explicit confirmation.

Publishing creates a separate engine-managed copy/index inside AnythingLLM local storage. Household
deletion, ASQ report deletion and normal stack shutdown do not invoke this knowledge-source lifecycle and
do not remove either copy. Managed withdrawal is therefore not proof that WAL, filesystem snapshots,
backups, prior downloads/exports, or unknown engine documents have been erased. The feature remains limited
to public or explicitly authorized material and does not turn the catalog into a backup-cleanup mechanism.
If AnythingLLM accepted a managed upload before the product committed its mapping, a later publish retry may
find that exact version by managed title and filename prefix and attach the existing document to the validated
Workspace. This recovery avoids another retained copy; it does not delete ambiguous or unrelated documents.
The product catalog is not a backup of the engine index, and the engine index is not a backup guarantee for
the catalog. RAGFlow lifecycle management, citation locators, and an automatic/background reconciliation
queue remain out of scope. The fixed ARM64 AnythingLLM publish→retrieve→check→rebuild→withdraw→retry
attended canary has not yet been completed, so implementation and automated contracts are not an end-to-end
deletion attestation.

The C3.1 metadata-preview action is transient. PDF bytes go only to the fixed loopback Docling sidecar;
the metadata pass converts only pages 1–4 with table-structure extraction disabled, while the later draft
and publication paths retain the complete original. Markdown/text bytes are decoded in the Alpha process. Extracted lines, inferred metadata and model output
are not written to the catalog, PostgreSQL, browser storage or logs. If the admin separately opts into model
assistance, at most 160 extracted lines and 30,000 characters—not the original file—are sent to the currently
selected reviewed generation provider. Provider-side handling follows that provider's existing reviewed
terms. The browser fills only empty fields; persistence still requires a separate draft-save action.

The D1 toy-and-book module persists toys, toy ability links, challenges, play events, books, reading
goals and reading events in seven separate `0012_local_pilot_child_toys_and_books` relations. Their
sensitive payloads use PAF2, FORCE RLS, household stop-use/purge and the same offline
archive/quarantine/restore evidence boundary as the other supervised Alpha records. Archive retains the
selected item and its history and makes the parent plus its nested records read-only until explicit restore.
Play and reading event payloads remain encrypted, while the validated calendar-only `occurred_on` routing
column is stored in plaintext so household-scoped indexes and opaque cursors can order a timeline by when an
event happened rather than when it was entered. The column does not contain a timestamp, child name or note;
it remains covered by the same household RLS, purge, archive and attestation boundary. Explicit event deletion or confirmed item cascade deletion removes the
active database rows in one domain transaction, but does not claim erasure from PostgreSQL WAL,
snapshots, backups or prior exports.

The first resource-holdings increment keeps lifecycle and physical possession as separate encrypted
facts. `active | archived` continues to control application mutability; `held | sold | gifted`, purchase
channel, canonical fixed-decimal amount and uppercase ISO-4217 currency live only inside the PAF2 resource
payload. Amount and currency are retained as a pair. ISBN, barcode, brand, model, search terms and duplicate
candidates are not copied into plaintext indexes, caches, logs or telemetry. Household search and duplicate
preflight decrypt only the bounded household set inside the principal transaction, and never query or return
another household's records.

Canonical `child-toy/v1` and `child-book/v1` ciphertext remains readable. The reader adds `held` and null
purchase fields only to the in-memory projection; it does not rewrite a row merely because it was read.
New and subsequently edited resources use versioned v2 payloads. A legacy client update merges the current
v2 holding/purchase extension instead of erasing fields it cannot represent. This evolution adds no SQL
migration and does not change the existing stop-use, purge, archive, offline restore, WAL, snapshot, backup
or export boundaries.

Duplicate preflight and create share one request-local attempt/idempotency key. Candidate projections and
the unsaved editor draft remain page/request-local. Opening an old record does not copy its nested history;
explicitly creating another physical copy stores a new top-level resource while the old events/goals/
challenges remain bound to the old ID. A timeout retry with the same attempt converges on the same record;
a later intentional copy requires a fresh attempt. Search, preflight and create do not invoke catalog,
generation, OCR, photo understanding or a knowledge provider.

D1.2 adds a separate `catalog_lookup` disclosure boundary. Toy lookup may send only name, brand, model,
barcode and locale to the explicitly selected provider; book lookup may send only ISBN, title, author,
publisher and locale. It must not send child identity, dates, observations, member identity or household
notes. Qwen catalog lookup reuses the locally stored approved Qwen key/workspace/retention selection but
uses fixed model `qwen-plus`, independently from chat model selection. The adapter keeps only
catalog fields backed by valid returned provenance: an unprovenanced optional field is discarded rather
than retained or assigned a fabricated source, while a candidate without a sourced identity field is
discarded. Open Library requires no key;
Google Books uses an administrator-configured catalog-only key. Unconfirmed candidates, complete search
pages, form-prefill snapshots and raw model responses remain transient. Candidate cancellation, failed
re-query, logout or account switch discards the candidate and restores or clears its unconfirmed prefill;
it does not create a retained record. A confirmed record may retain normalized fields,
provider/external IDs, timestamps, field provenance, evidence level, necessary source URLs and bounded
source summaries. Query URLs are protected as family payload because their parameters may reveal input.
No lookup result is written to AnythingLLM, and a failed provider is never silently replaced. Provider-
side handling remains subject to that upstream account's terms; implementation and mocked tests do not
constitute real-upstream quality acceptance or production approval.

D1.3A resource-photo intake is a separate, transient disclosure boundary. After a fresh per-request
acknowledgement, one to three admitted JPEG/PNG images may be sent to the fixed Qwen visual model bound to
the already configured and family-data-approved Qwen credential. Each image is limited to 7 MiB and the
request to 12 MiB total. The API request excludes local filenames, child identity, dates, resource events,
family observations, notes and the rest of the toy/book library. Browser previews, `File` objects, object
URLs and base64 request material remain local to the page/API request. Before disclosure, the server removes
JPEG/PNG EXIF/GPS, XMP, IPTC, comment and text/application metadata; an image that cannot be safely sanitized
is rejected rather than sent unchanged. Decoded source bytes, sanitized provider bytes, full recognized text, typed candidates, evidence and
raw provider responses remain request/page-local and must not enter PostgreSQL, the knowledge engine,
offline archives, cache APIs, logs, metrics or telemetry. Cancellation, logout, account/session change and
relevant workspace reset revoke object URLs and discard the photos, consent and candidates; a late response
from an older identity generation is ignored.

The photo stage retains only transient identity clues and does not attempt to fill catalog details. Its
primary next action sends a bounded, validated identity seed—not an image—to the explicitly selected catalog
provider. A toy seed requires a name or valid barcode and may include brand/model as auxiliary fields; a book
seed uses a valid ISBN or title and may include author/publisher as auxiliary fields. A clue-only fallback and
any selected catalog candidate fill empty editor fields only and create no durable row; final toy/book save
remains a separate explicit action. Catalog candidates must carry
resolvable provenance for every populated adoptable field. If the family saves a clue-only value without
catalog provenance, it is stored as a user-confirmed field, not as retained model/photo evidence. Provider-side
image processing and retention still follow the exact Qwen account, region and reviewed `none`/
`contractual` terms; local transience and `store` behavior do not prove upstream zero retention. D1.3A does
not provide a local photo library. Encrypted primary photos, thumbnails, retained-media re-encoding/
metadata policy, cascade deletion, household purge and export require the separate D1.3B media lifecycle
before any image may be retained.

D2.1 adds encrypted child-resource provenance to member-private conversation turns only after an
explicit toy-progress, book-reading, book-comprehension, or mixed-progress intent. The active-only
selector reads resource identity plus dated play/reading events; it does not read ability links,
challenges, or goals. One turn retains at most five resource snapshots and five selected event
coordinates in total: kind, internal ID, version, bounded label, plus event ID/version/occurrence date
and the generation-boundary use flag. These fields follow the conversation's unresolved retention
period and PAF2 protection. Older turns decode the field as null and are never enriched from the current
library. The public Web projection derives a disclosure label and does not render IDs; the generation
projection omits IDs, catalog URLs, and unselected records. It may send the selected labels, bounded
resource metadata, dated event stages/signals, and bounded family observation text only to the already
reviewed generation provider. It never sends family resource data to AnythingLLM/RAGFlow. No-match and
repository-unavailable results are retained as non-disclosed status provenance in fixed local-policy
turns and call neither knowledge retrieval nor generation.

D2.2 allows the browser to submit one exact toy/book kind, internal ID, and version for a single turn.
That pending selection exists only in page memory and is cleared after success, logout/identity or
conversation switch, successful archive/delete, or a stale-target response; an unknown-outcome retry
keeps the frozen coordinate. The server resolves it under the current principal and exact active version.
The encrypted turn provenance stores the effective target and its one matching source coordinate so an
exact replay cannot return another resource's answer. The wider generation projection may transiently
include bounded toy ability links/challenges or book reading/comprehension goals plus at most five selected
events and a code-computed window summary. Those wider records are not copied wholesale into turn
provenance, and IDs, catalog URLs and unselected records do not enter the generation provider. The model's
suggestions are answer text only and never create or update a challenge, goal, ability link, or event.

Archiving or renaming a resource does not rewrite an already stored turn snapshot. Archived resources
are excluded from new D2.1 selection and cannot satisfy a D2.2 exact target. Permanent toy/book deletion removes the active resource and
cascaded domain rows but deliberately does not delete independent conversation text or its encrypted
provenance; deleting that copy requires deleting the member-private conversation or applying household
purge. The deleted resource is excluded from all later repository selection, and any prior turn with
child-resource provenance is excluded from later provider conversation history so the old snapshot
cannot bypass current lifecycle rules. Opening an old source always reauthorizes the current detail; a
deleted or inaccessible record is reported unavailable rather than replaced by a same-name item. None of these operations proves WAL, snapshot, backup,
provider-side processing, or prior export erasure.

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
current confirmed health record only when the local Alpha experiment switch enables health answers and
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

E1.4 identity-only profiles remain in the existing `Confirmed child facts/versions` category and the
existing encrypted profile-revision table. A canonical v3 protected envelope contains exactly nickname
and birth date; it uses the same PAF2 ciphertext, household scope, version/lifecycle metadata, history,
confirmation, retirement and purge boundary as earlier profile revisions. There is no SQL migration,
plaintext identity copy, new retention category, or automatic rewrite of existing ciphertext. Saving or
confirming the first v3 identity does not create, stage, or retain a growth-journal entry.

Legacy basic-profile interests and routine notes remain retained inside dated v1/v2 profile revisions
under that same category. Protected envelope v2 payloads include `observedAt`; older four-field v1
envelopes receive an in-memory observation date from their original confirmation/update timestamp.
Readers retain v1/v2 compatibility, but neither version is automatically rewritten as v3 or copied into
the native journal table. The Web exposes legacy observations only in a bounded, separately labelled
read-only compatibility view while all older encrypted revisions remain retained until household purge.

E1.1B1 adds a separate `Child growth-journal entries` category for newly saved observations. Each row
stores plaintext household/UUID coordinates, lifecycle/version timestamps and `observed_on` for bounded
date filtering; interests and routine notes remain inside a dedicated PAF2 ciphertext. Either active
spouse may create, edit, archive, restore, or explicitly delete one native entry. A native mutation does
not create a profile revision, and profile mutation does not rewrite native journal rows. SQL migration
does not decrypt or copy legacy observations into the new category.

E1.3 permits a bounded native-journal disclosure only after an explicit read-only interest, routine or
journal-history intent. A latest request selects at most one active row and a recent/change request at
most five. The provider receives only selected observation dates, interests and optional routine notes;
it does not receive journal IDs, versions, lifecycle state, birth date or unselected rows. Legacy-profile
interests/routine are omitted whenever native context is present. No-match and repository-unavailable
paths call neither generation nor knowledge retrieval, and native journals are never ingested into
AnythingLLM/RAGFlow, OCR or catalog services.

Each applicable member-private turn retains encrypted status, generation-boundary use and at most five
exact journal ID/version/date coordinates plus interest-count/routine-presence display summaries. It does
not duplicate the journal body. This provenance follows the conversation retention period and remains
unchanged if a journal is edited, archived or deleted; an old conversation therefore can retain its
answer-time source summary until that conversation or the household is purged. Journal-backed turns do
not re-enter ordinary provider history. A topic-free follow-up must reauthorize every exact active
ID/version and stops locally after version drift, archive, deletion or access loss. Deleting one journal
removes its active row and prevents future selection, but does not prove erasure from WAL, snapshots,
backups, prior exports, provider-side processing from an earlier turn or independent conversation
provenance.

E1.4 list/create view state for ASQ-3, health exams, and knowledge materials is browser-memory
presentation state and does not create another retained record. The dashboard pending summary is likewise
a bounded snapshot derived from the current member's already authorized profile and collection responses;
it is not a task queue or aggregate read model. It retains no task ID, assignment, read/completion state,
report/source ID, filename, record body, credential, or stable family/member coordinate, and it is cleared
on logout, session loss, or account switch. E1.7A supersedes only this dashboard-summary implementation;
the historical E1.4 presentation state itself created no retained rows.

E1.7A adds `0018_local_pilot_review_work_items`, a deliberately narrow persistent review-inbox projection
for `child_profile`, `asq3_report`, `health_exam`, and `knowledge_source`. Its item retains an opaque
household-scoped subject reference, exact source version, closed action/required-role values,
`open | closed` lifecycle and only the minimal timestamps needed to maintain those states. A separate
`(household, item, member, readAt)` marker provides per-member read presentation. It does not retain a nickname, title,
report field, correction diff, note, original, filename, OCR/RawDocument evidence, provider content or
credential, or an AnythingLLM/RAGFlow workspace/document coordinate. The authoritative source repository/
catalog remains responsible for content, versions, confirmation, deletion, publication, and external
cleanup.

Each inbox GET claims a household-scoped database generation lease before any source read. Only the
current generation may apply projection changes in the reconciliation transaction; a superseded request
cannot overwrite newer state and must report all four sources incomplete, never authoritative zero.
The lease retains only a household generation coordinate, no source content, and follows the same
household stop-use/purge and relational-data retention boundaries as the inbox rows.

Marking an inbox item read does not close it and does not shorten or extend the source object's retention.
An item update or reopen makes an older marker unread again when `readAt < item.updatedAt`.
Only source-domain reconciliation can close an item after the represented action is no longer pending; a
new source version/action is not hidden by an earlier version's read state. Ordinary inbox reads return
only open items, while closed minimal rows may remain as lifecycle evidence under the same unresolved local
Alpha relational-data retention decision. Household stop-use/purge covers these household-scoped rows. A
single-report or knowledge-source deletion may cause its task projection to close, but the inbox cannot
restore deleted content and is not another content backup. This still makes no claim about erasure from
PostgreSQL WAL, snapshots, backups, or prior exports.

Inbox GET/reconciliation, per-item read, dashboard display, and navigation invoke no generation provider,
OCR, Docling, catalog lookup, AnythingLLM, or RAGFlow. A partial source failure preserves uncertainty and
must not be retained or displayed as an authoritative zero. E1.7A does not add imported files, background
document jobs, assignments, deadlines, notifications, bulk confirmation, or a general workflow engine.

UI-C1 quality diagnostics add no retained category or diagnostic event table. The server can project one
current member's exact conversation request from the already encrypted turn provenance, but the projection
itself is not persisted and does not extend or shorten that turn's existing retention. It excludes the
question, answer, child/resource labels, report values, filename, OCR/RawDocument text, retrieval query/chunk,
provider body, credential, endpoint and upstream identifier. The exact local request coordinate may be
echoed only to bind the response to the requested turn; the Web keeps it undisplayed in current page memory.
Browser-only run entries retain at most the newest 30 items in page memory and are cleared on reload,
logout, session loss or account switch; they are not written to
localStorage, IndexedDB, product tables, logs or a knowledge engine. Diagnostic `schemaVersion` describes
only the projection and cannot substitute for an unrecorded generation/business contract. Provider/fallback
states prove only that execution entered a provider path, not that a remote service received it. The run's
provider/model are projected from the existing immutable conversation binding; optional turn metadata adds
only `modelVersion` and bounded latency/unit metrics after it agrees with that binding. This does not create a
new retained identifier, adapter-version field or delivery receipt. `local_policy` / `local_safety` expose the
binding but are marked as a skipped provider path. Document
diagnostics keep local original-file OCR separate from a later, separately consented semantic-evidence
disclosure. The snapshot may issue credential-free GETs only to the fixed loopback AnythingLLM `/api/ping`
and Docling `/ready` readiness paths; those probes carry no family content and their bodies are not retained.
The knowledge result identifies only a fixed-loopback connector and reports
`downstreamDisclosure=not_observed`; AnythingLLM configured/readiness cannot establish whether a downstream
embedding or LLM provider receives content, and the projection does not assert `sourceLeavesDevice=false`.
Run-detail inspection performs no probe, and neither path runs generation, OCR/parsing, retrieval, catalog
lookup or a mutation. The UI-C1 browser entries cover only snapshot/runtime refresh, provider synthetic
connection testing and knowledge retrieval preview; document/OCR preview, resource-photo recognition and
catalog lookup are not silently retained as diagnostic runs. Future additional operation traces or
cross-restart traces require a new data-minimization and retention/deletion review and are not authorized by
this policy.

E1.5 adds correction-lineage metadata to the same retained structured-report category through
`0017_local_pilot_structured_document_lineage`: `lineage_root_id`, `corrects_id`, `revision_number`, and
`is_current`. Migration does not decrypt report bodies or infer relationships; every pre-existing row
becomes its own revision-1 root. A correction is retained only after at least one business field or the
effective source differs; create/PATCH rejects an empty correction without storing another row or source.
Creating a non-empty correction decrypts and validates the exact current confirmed parent only in bounded
server memory, then re-protects the structured payload and retained source under the new child coordinates.
A replacement source is optional through the existing draft update contract. Confirmation changes only
the parent's current flag; its confirmed status, version, payload/source, confirmation provenance, and
timestamps remain retained unchanged. A confirmed correction therefore intentionally adds another
retained report/source version rather than overwriting or shortening the original retention period.

The server-computed typed diff and the wife's transient review acknowledgement are not stored as a
separate document or browser record; lineage, lifecycle, actor, and confirmation timestamps remain the
durable audit evidence. Existing conversation provenance continues to retain only the exact report
ID/version and bounded display metadata used for that turn, not another source copy. Trends, latest-health
selection, and new conversation binding read current confirmed versions only, while an old exact turn
remains readable without being rewritten to its successor. Confirmed lineage nodes are therefore denied
single-row deletion; no whole-lineage deletion or predecessor resurrection is introduced. Existing
household-wide purge semantics still cover all report rows, but continue to provide no WAL, snapshot, or
backup erasure proof.

The system supports category-specific retention and immediate stop-use semantics, but no production duration is approved yet. The following values must be agreed and dated:

| Category                       | Active retention | Delete deadline | Backup rotation | Exported by default |
| ------------------------------ | ---------------- | --------------- | --------------- | ------------------- |
| Raw private conversation       | TBD              | TBD             | TBD             | no                  |
| Downloaded channel media       | TBD              | TBD             | TBD             | no                  |
| Immutable source documents     | TBD              | TBD             | TBD             | with authorization  |
| Parsed/OCR derivatives         | TBD              | TBD             | TBD             | with source         |
| Confirmed child facts/versions | TBD              | TBD             | TBD             | yes                 |
| Child growth-journal entries   | TBD              | TBD             | TBD             | yes                 |
| Toys/books and dated events    | TBD              | TBD             | TBD             | yes                 |
| Review inbox refs/read markers | TBD              | TBD             | TBD             | with source index   |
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

Manual family-administrator conversation review reads bounded pages of existing encrypted messages. Search terms, decrypted excerpts, feedback and diagnostics are transient to the review request and page. Migration 0026 stores the household and actor identifiers, optional target and conversation identifiers, action, database access outcome and timestamp for auditing. The recorded outcome describes the database access decision. A later revocation may still block the HTTP response. Stopped or absent households do not acquire new review audit rows. The household purge covers existing audit rows. Existing retention rules for the original conversations still apply.

## Shared Web request counters

When PostgreSQL rate limiting is enabled, each row contains only a purpose-specific keyed digest, a count and the database expiry of its 60-second window. The digest covers the deployment origin and the existing client or member limit key. Expired rows no longer constrain requests. Subsequent traffic removes expired rows in bounded batches, so an idle database can retain expired digests until traffic resumes. Full database backups include these rows and follow the backup retention policy. On a planned transfer, verify the stopped snapshot before admitting requests that can write counters.

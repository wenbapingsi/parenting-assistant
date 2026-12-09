# Provider approval matrix

Status: draft; no external provider is generally approved for real family data in the default or
production composition.

The separate [supervised local real-text Alpha](runbooks/local-real-text-alpha.md) exposes a fixed
local catalog of OpenAI, MiniMax, Qwen, GLM and Kimi. A provider may be selected only after both
adults consent and the local administrator records the reviewed model, retention choice and
family-data approval in the owner-only provider vault. This is a local, `productionReady=false`
exception, not a general provider approval or evidence of region-specific routing or data
residency. Saving an API key or passing a synthetic connection test does not constitute approval.

Alpha.2 explicitly excludes OpenAI from family-data calls. The current local administrator cannot
capture an approved concrete region, bind a credential version or safely map the configured entry to
the `openai-responses` transport identity. OpenAI may remain visible for saving and displaying
configuration, but its local synthetic connection test and family-data path both stay fail closed; the
separate protected cloud-smoke path is not that button and is not enabled for this release. `configured`
never means callable.

Architecture constraint: production ASR and OCR must integrate mature reviewed
services through replaceable provider adapters. This project will not train,
host, or maintain its own speech-recognition or OCR models. The supervised Alpha may use the
macOS-owned Vision framework on the same machine; local project code remains limited
to safe media handling, native-framework invocation, deterministic field mapping, normalization,
minimum-necessary disclosure, output validation, confidence handling, audit, and conservative
fallback. Semantic document matching and direct document parsing are separate capabilities. The
former may send bounded recognized text to one selected generation provider; the latter has its own
selection and may send one explicitly acknowledged source image or PDF to fixed Qwen3.5-OCR. Neither changes
the conversation model or legacy OCR-provider selection. The phase-B2 unified intake follows the
single parser already selected by the husband/admin; it does not select or fail over to a different
cloud provider per document.

A second, narrower exception is composed only into the supervised Alpha's ASQ-3 and health-exam
preview routes: a local
Docling Serve process may run its `rapidocr` Chinese OCR plus accurate table/layout profile on the same
machine and normalize an admitted PDF/JPEG/PNG to `RawDocument v1`. The husband/admin selects
`docling_local` independently in the ASQ form, while the health page chooses it per preview; the exact
loopback Alpha constructs it and falls back only to the local Vision pipeline. The pinned v1.32.0 sidecar and generated non-PII canary completed on
2026-09-11 with provider version `1.10.0` and a content-free valid RawDocument summary. This exception
does not approve local OCR for production or establish representative family-report quality.
`child-health-exam/v1` is now durable only after a separate human source review and save; the
Docling/semantic preview itself remains transient and has no write authority.

The 2026-10-09 C2.5 local stack command and authenticated WebUI readiness panel do not add or approve
any provider. They only check the fixed Alpha Web, AnythingLLM and Docling loopback coordinates and
keep endpoint reachability separate from synthetic provider tests and real-document quality evidence.
AnythingLLM and Docling remain optional components with independent data ownership; unified stop
preserves their local data and configuration.

The D1.2 toy-and-book module implements a separate `catalog_lookup` capability. Qwen toy lookup and
book enrichment reuse the configured Qwen key/workspace/retention approval but use fixed catalog model
`qwen-plus`; they do not follow the selected chat provider/model. Qwen structured catalog requests
do not set `max_tokens` or `max_completion_tokens`; candidate count, field lengths, response bytes,
timeout, and cancellation remain bounded without risking a truncated JSON document. Book lookup also supports keyless
Open Library and Google Books with a separately administrator-configured API key. These are not chat,
OCR, knowledge-retrieval, or generic Web retrieval fallbacks, and adapters are always selected
explicitly. Lookup may disclose only product/book identifiers and locale, never child identity, dates,
observations, member identity, or household notes. Candidates remain transient until human selection;
the product retains only normalized selected fields and bounded provenance. Open Library title search
uses the first usable match in the `editions.docs` projection from one bounded Search API request, avoiding per-edition
or per-author N+1 calls; malformed siblings and missing-cover sentinels are skipped without inventing data.
It does not treat a work-level aggregate or the first work `edition_key` as an owned edition. Google Books
`printType` is not mapped to physical binding. A valid Google Books ISBN is queried on its own, without
locale, author, or publisher restrictions that could suppress an exact edition match. Both adapters emit provenance only for non-empty accepted
fields, and all retained source/image URLs must be canonical, credential-free HTTPS URLs within the UTF-8
limit and an adapter-controlled host allowlist. Candidates are validated independently: a structurally
malformed candidate is quarantined while valid siblings remain reviewable. For otherwise parseable
candidates, the adapter applies a trusted-field projection: a toy `name` or book `title` is retained only
with valid same-candidate provenance; invalid optional book values and optional fields with missing or dangling provenance are cleared;
invalid toy abilities are dropped individually. It never synthesizes provenance or reclassifies a network
claim as user input, and only a missing valid `name`/`title` source rejects the entire otherwise parseable
candidate. This does not relax canonical HTTPS, referential, or complete provenance requirements for any
retained field. A later quality slice may use DashScope native search
source metadata followed by a separate structured mapping pass so source URLs are bound by code rather
than emitted by the model. That two-stage source path is not implemented or attended-validated yet. Mocked contract tests are
complete, but real-upstream Chinese toy/book attended quality, account terms, region and quota review
remain open and no candidate is approved for default/production use. Official protocol references:
[Alibaba Cloud web search](https://help.aliyun.com/zh/model-studio/web-search/),
[Open Library Books API](https://openlibrary.org/dev/docs/api/books),
[Open Library Search API](https://openlibrary.org/dev/docs/api/search), and
[Google Books Volumes search](https://developers.google.com/books/docs/v1/using).

D1.3A adds a separate `resource_photo_understanding` capability. It reuses only the configured and
family-data-approved Qwen credential/workspace, binds the code-fixed `qwen3.5-35b-a3b` visual model, and
does not follow the selected chat model, document parser, OCR provider, or catalog provider. After an
explicit per-request disclosure acknowledgement it may receive one to three validated JPEG/PNG images,
at most 7 MiB each and 12 MiB in total. Before provider disclosure the API removes EXIF/GPS, XMP, IPTC,
comments and PNG text/application metadata; an image that cannot be safely sanitized fails locally rather
than being sent unchanged. The adapter emits strict toy/book candidates with source-image
indices and distinguishes visible text from visual inference. It emits only catalog identity anchors such
as a toy name/model/barcode or book title/author/ISBN; age, play, ability, safety and publication details
belong to the later sourced catalog lookup. A toy lookup requires at least a name or valid product code,
and standard-length numeric GTIN values must pass their check digit. Catalog candidates are accepted only
when every populated adoptable field resolves to a source carried by that candidate. Files, full recognized
text, candidates, and raw responses remain transient. It does not receive filenames, child identity, dates,
events, family
notes, or existing library contents. A later catalog lookup is a separate explicit request and receives
only the adopted bounded text/identifier query—never the photos. There is no fallback to another visual
provider. Mocked contracts do not establish real-photo quality, account terms, region/retention guarantees,
or default/production approval. Official capability references:
[Qwen visual understanding models](https://help.aliyun.com/zh/model-studio/vision-model) and
[OpenAI-compatible Qwen visual API](https://help.aliyun.com/en/model-studio/qwen-vl-compatible-with-openai).

D2.1 does not add a provider. It allows the already selected, family-data-reviewed **generation**
adapter to receive a separate minimal family-resource projection only for an explicit toy progress,
book reading, book comprehension, or mixed-progress request. The active-only selector reads resource
identity and dated play/reading events, not ability links, challenges, or goals. Across one request the
projection contains at most five saved resources and five dated events; it may include the bounded saved
label, necessary resource metadata, event date/stage/signals, and bounded family observation text. It
excludes resource and event IDs, catalog/source URLs, lookup queries, unselected records, and the rest of
the library. AnythingLLM/RAGFlow never receives this projection. No-match and repository-unavailable
outcomes use fixed local policy and make zero knowledge/generation calls.

The encrypted turn stores local source coordinates; the WebUI shows a deterministic redacted source
panel. `provider_context` means the projection reached the generation-adapter call boundary, not that an
upstream service successfully received, cited, or agreed with it. A provider fallback therefore keeps
that disclosure while stating that the local fallback answer did not use the records. Real family testing
still requires the exact provider/account/model/region/retention approval already required for generation.

D2.2 also does not add a provider. A member may select one exact active toy/book version for one turn;
the server then replaces the D2.1 multi-resource search with a single-resource projection. Only that path
may additionally include bounded toy ability links/challenges or book reading/comprehension goals. Code
computes the first/latest dates and stages, observed challenge/goal links or comprehension signals, and
current-window evidence gaps from at most five selected events before generation. The adapter receives
that summary separately from catalog/source claims and family observations, without resource/subrecord/
event IDs, catalog URLs, unselected history, or the rest of the library. The model may suggest a next play,
shared-reading, or observation step, but no provider output writes back to the resource domain. Exact-target
repository failures and pre-commit selected/conversation-bound provider-configuration binding failures
abort without a stored turn; they are not converted into a misleading no-match answer or sent to a second
provider. Real family use remains subject to the same selected generation provider review.

| Capability                   | Candidate                                                                                                    | Endpoint coordinate / region                                                                                         | Retention                                                                                                             | Timeout                                                                                             | Structured output                                             | Real family data                                                                                                                                                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Generation                   | local deterministic mock                                                                                     | local                                                                                                                | none                                                                                                                  | bounded                                                                                             | yes                                                           | synthetic only                                                                                                                                                                                                                                      |
| Generation                   | OpenAI Responses `gpt-5.4-mini-2026-03-17`                                                                   | `https://api.openai.com/v1/responses`; residency unapproved                                                          | reviewed `none`/`contractual`; `store: false`                                                                         | bounded                                                                                             | strict JSON Schema                                            | blocked in Alpha.2/default/production; reopen only after approved concrete-region capture, credential-version binding and `openai-responses` transport identity mapping                                                                             |
| Generation                   | MiniMax Chat Completions `MiniMax-M3`                                                                        | `https://api.minimax.cn/v1/chat/completions`; not a residency claim                                                  | reviewed `none`/`contractual`                                                                                         | bounded                                                                                             | JSON-only instruction + strict Zod                            | default/production blocked; supervised local Alpha only after exact review                                                                                                                                                                          |
| Generation                   | Qwen Chat Completions `qwen3.7-plus`                                                                         | DashScope default endpoint or fixed Beijing workspace host                                                           | reviewed `none`/`contractual`                                                                                         | bounded                                                                                             | JSON-only instruction + strict Zod                            | default/production blocked; supervised local Alpha only after exact review                                                                                                                                                                          |
| Generation                   | GLM Chat Completions `glm-5.2`                                                                               | `https://open.bigmodel.cn/api/paas/v4/chat/completions`; not residency                                               | reviewed `none`/`contractual`                                                                                         | bounded                                                                                             | JSON-only instruction + strict Zod                            | default/production blocked; supervised local Alpha only after exact review                                                                                                                                                                          |
| Generation                   | Kimi Chat Completions `kimi-k3`                                                                              | `https://api.moonshot.cn/v1/chat/completions`; not a residency claim                                                 | reviewed `none`/`contractual`                                                                                         | bounded                                                                                             | JSON-only instruction + strict Zod                            | default/production blocked; supervised local Alpha only after exact review                                                                                                                                                                          |
| Embedding                    | not selected                                                                                                 | unknown                                                                                                              | unknown                                                                                                               | unknown                                                                                             | n/a                                                           | blocked                                                                                                                                                                                                                                             |
| Knowledge retrieval          | AnythingLLM + built-in LanceDB (ARM64 default)                                                               | local `http://127.0.0.1:3001/api/v1/workspace/:slug/vector-search`                                                   | engine-managed index plus product-local public-source originals/catalog v2, lifecycle state and encrypted source note | publish 120 s; preview 15 s; conversation 4 s; lifecycle operations bounded and cancellable         | bounded chunk candidates plus permanent governed allowlist    | supervised local C2/C3.1/C3.1B retrieval, publish, exact check/rebuild and withdraw cleanup; public/authorized source documents only; fixed-image destructive attended canary pending; no family source documents or default/production composition |
| Knowledge retrieval          | RAGFlow external engine (advanced option)                                                                    | local `http://127.0.0.1:9380/api/v1/retrieval`                                                                       | engine-managed; product stores only encrypted source note                                                             | preview 15 s; conversation 4 s                                                                      | bounded chunk candidates                                      | supervised local C2 preview + conversation retrieval; public/authorized source documents only; no family source documents or default/production composition                                                                                         |
| ASR                          | Alibaba Cloud Intelligent Speech Interaction (preferred)                                                     | cn-shanghai / cn-beijing / cn-shenzhen                                                                               | unreviewed                                                                                                            | bounded                                                                                             | required                                                      | blocked                                                                                                                                                                                                                                             |
| OCR                          | macOS Vision local adapter                                                                                   | same supervised Mac; no network destination                                                                          | none; transient                                                                                                       | bounded                                                                                             | field candidates                                              | supervised local Alpha default only                                                                                                                                                                                                                 |
| OCR                          | Alibaba Cloud OCR `2021-07-07` RecognizeGeneral                                                              | allowlisted cn-hangzhou endpoint; residency unconfirmed                                                              | reviewed `none`/`contractual`                                                                                         | bounded                                                                                             | field candidates                                              | default/production blocked; Alpha only after independent approval                                                                                                                                                                                   |
| Document parsing             | `qwen-document-ocr` / `qwen3.5-ocr`                                                                          | fixed native image endpoint or public/workspace Responses PDF endpoint                                               | reuse reviewed Qwen `none`/`contractual`; PDF `store:false`                                                           | 90 s                                                                                                | field-tolerant `ocr_result.kv_result`                         | default/production blocked; supervised local Alpha only after Qwen approval, separate parser selection and source consent                                                                                                                           |
| Resource photo understanding | Qwen `qwen3.5-35b-a3b` general vision                                                                        | configured fixed Beijing workspace endpoint; independent of chat/parser/catalog                                      | reuses reviewed Qwen `none`/`contractual`; local request and candidates transient                                     | bounded and cancellable                                                                             | max 3 typed toy/book candidates with per-field image evidence | supervised Alpha preview only after per-request consent; no filenames/child facts; real-photo attended quality unverified; default/production blocked                                                                                               |
| Document normalization       | `docling-serve` / `docling-standard-pipeline` + `rapidocr` `ch`                                              | host `127.0.0.1:5002` → container `/v1/convert/file` on `5001`                                                       | local transient; no parsing-derivative persistence                                                                    | preview 90 s; adapter max 120 s                                                                     | strict `RawDocument v1`; optional page range/table profile    | default/production blocked; supervised local previews; C3.1 metadata uses pages 1–4 without table model; pinned non-PII canary passed, real-report quality unverified                                                                               |
| Semantic document matching   | selected MiniMax, Qwen, GLM or Kimi generation adapter; OpenAI registered but family-data blocked in Alpha.2 | exact endpoint/model of the selected provider snapshot                                                               | reviewed `none`/`contractual`                                                                                         | bounded                                                                                             | strict evidence-grounded JSON                                 | default/production blocked; supervised local Alpha only after provider approval and per-request recognized-text consent; also supports optional C3.1 public-source metadata prefill                                                                 |
| Document intake routing      | local `local-document-intake-v1` schema adapters                                                             | same-process; reuses one parser result                                                                               | request-local; optional user-downloaded feedback                                                                      | within parser request                                                                               | typed route, field value and evidence                         | supervised local Alpha only; no provider choice, no database write, unknown routes remain manual                                                                                                                                                    |
| Catalog lookup: toys         | Qwen `qwen-plus` with forced Alibaba Cloud web search                                                        | configured DashScope default/Beijing workspace; independent of chat                                                  | reuses reviewed Qwen `none`/`contractual`; selected normalized fields/provenance local                                | 30 s operation; no output-token cap; response bounded + cancellable                                 | max 5 product candidates + sourced ability links              | supervised Alpha implementation; per-candidate quarantine + trusted-field projection; invalid abilities dropped individually; no provenance synthesis or HTTPS weakening; real-upstream attended quality unverified; default/production blocked     |
| Catalog lookup: books        | Open Library Books/Search API                                                                                | `https://openlibrary.org`; no API key; stable non-user agent without personal contact; region/residency not asserted | upstream terms unreviewed; selected normalized fields/provenance local                                                | 30 s operation; one request per lookup and default unidentified rate assumed; bounded + cancellable | max 10 query-matched edition candidates                       | supervised Alpha implementation; public bibliographic identifiers only; real-upstream attended quality unverified; default/production blocked                                                                                                       |
| Catalog lookup: books        | Google Books Volumes API                                                                                     | `https://www.googleapis.com/books/v1/volumes`; separate admin API key                                                | upstream terms unreviewed; selected normalized fields/provenance local; API-key terms require review                  | 30 s operation; bounded + cancellable                                                               | max 10 volume candidates                                      | supervised Alpha implementation; public bibliographic identifiers only; real-upstream attended quality unverified; default/production blocked                                                                                                       |
| Catalog lookup: books        | explicit Qwen `qwen-plus` forced-web enrichment                                                              | configured DashScope default/Beijing workspace; independent of chat                                                  | reuses reviewed Qwen `none`/`contractual`; selected normalized fields/provenance local                                | 30 s operation; no output-token cap; response bounded + cancellable                                 | max 10 edition candidates with field sources                  | supervised Alpha implementation; per-candidate quarantine + trusted-field projection; no provenance synthesis or HTTPS weakening; no silent fallback; real-upstream attended quality unverified; default/production blocked                         |
| Web retrieval                | not selected                                                                                                 | unknown                                                                                                              | snapshot required                                                                                                     | bounded                                                                                             | required                                                      | blocked                                                                                                                                                                                                                                             |

Approval requires contractual region/data-processing review, retention controls, failure behavior, cost limits, and a dated owner decision. API keys alone do not constitute approval.

For ASR, OCR, and document parsing, approval additionally requires a synthetic Chinese contract
evaluation covering critical numbers, bounded evidence behavior, and any coordinates/confidence the
selected provider actually exposes. If
no mature cloud candidate passes, the corresponding feature remains disabled;
an in-house recognition engine is not a fallback option for this MVP.

Implementation references: OpenAI/media evidence last verified on 2026-08-25; local Alpha catalog and
OCR/semantic document-prefill composition updated on 2026-09-09; Qwen3.5-OCR protocol and non-PII
public-endpoint interoperability checked on 2026-09-10; RawDocument/Docling injected contract added on
2026-09-11 and then connected to the exact local Alpha ASQ-3 preview with a pinned sidecar lifecycle,
three-choice parser selector, transient RawDocument-to-ASQ bridge, and local-only fallback. The same
day, the actual pinned sidecar returned provider version `1.10.0` and a valid content-free RawDocument
for a generated 2,590-byte PNG: one page, three elements, three text elements, 48 characters, and zero
tables. On 2026-09-13, `child-health-exam/v1` added a separate transient RawDocument/OCR mapper and Web
preview. The following lifecycle slice added encrypted, human-reviewed draft/confirmation storage and
a minimal latest-confirmed conversation projection; neither change sends originals to a generation
provider. The 2026-09-20 phase-B boundary now classifies child development, growth measurements and
teething interpretation as health-related and does not read the health repository for ordinary
requests. On 2026-09-21, `alpha:web` added a local-only experiment switch that defaults health answers
on and can be explicitly disabled at startup; only an explicit health intent may receive the minimal
projection. Its exact exam ID/version and generation-use flag stay inside the encrypted turn envelope,
and only a redacted version badge reaches the Web UI. On the same date, phase B2 added a same-process intake contract that
parses one source once, reuses the resulting evidence across the ASQ-3 and health adapters, and returns
only a review preview. It introduces no new provider or automatic provider fallback. No user report
was used for automated verification. The same date's basic-profile timeline change allowed a legacy
v1/v2 confirmed profile to add `observationDate`, derived `observationAgeMonths`, interests, and
routine notes to the already approved minimal child-profile projection. It sends neither birth date nor
older revisions; provider instructions must not present an older stage's interests or routine as current
facts. Post-creation identity correction and dated observation maintenance use separate local mutation
contracts; this changes no provider field or disclosure boundary.

On 2026-10-16, E1.4 made the current first-profile write identity-only. A confirmed v3 profile may
contribute only nickname and locally derived current age months to a provider-backed turn. It is not
padded with an empty interest list, routine note, observation date, or inferred stage fact. Existing
v1/v2 revisions remain readable without automatic ciphertext rewrite and may still contribute their
legacy observation only under the preceding compatibility rules. This is a storage and UI decoupling,
not a broader disclosure: identity save/confirmation, saved-list navigation for ASQ-3/health/knowledge,
and the dashboard's client-side pending snapshot call no generation, OCR, Docling, catalog, or knowledge
provider. Native growth-journal selection retains precedence over any legacy observation.

On 2026-10-15, E1.1B1 added independently encrypted native growth-journal records for local
maintenance. E1.3 subsequently permits a bounded disclosure only for explicit read-only interest,
routine, or growth-journal-history questions: latest requests select at most one active record and
recent/change requests at most five. The generation provider receives observation dates, interests,
and optional routine notes, never journal IDs, versions, lifecycle state, birth date, or unselected
records. Whenever this native context is present, legacy-profile interests and routine notes are
removed from the confirmed-profile projection so the two timelines cannot compete. Exact source
IDs/versions/dates and bounded display summaries remain encrypted in the turn envelope. No-match and
repository-unavailable paths call neither generation nor knowledge retrieval. Journal-backed history
is excluded from ordinary provider history, and exact follow-up fails closed after edit, archive, or
deletion. Native journals remain excluded from semantic document matching, OCR, catalog lookup, and
AnythingLLM/RAGFlow ingestion.

On 2026-09-22, C1 first implemented Apache-2.0 RAGFlow, then selected MIT-licensed AnythingLLM as the
ARM64 local default while keeping RAGFlow as an advanced option. AnythingLLM uses the official
Workspace `vector-search` API at fixed loopback and its built-in LanceDB; RAGFlow keeps its official
`/api/v1/retrieval` adapter and Dataset checks. The WebUI stores one selected engine/target and
redacted credential, runs a synthetic test, and previews bounded chunks. On 2026-09-24, C2 also made
the selected fixed-loopback engine available to model-required conversation turns after local safety,
permission and deterministic policy gates. The Agent requests at most four candidates with a four-second
deadline, treats their bounded bodies as untrusted references, and never lets them become baby facts or
actions. Retrieval failure or no match does not block generation. Local code appends the actual document
names and similarities—or an explicit unavailable/no-match note—to the encrypted reply; candidate bodies,
queries and upstream errors are not separately persisted. Child reports, profiles, conversations and notes
remain in the product database and must never be uploaded as knowledge documents. On 2026-10-09, C3.1
added a product-local immutable source/version catalog for PDF, Markdown and text plus an explicit
AnythingLLM publication adapter using the official document-upload API. Draft creation does not call the
engine. A successful admin-confirmed publish records the returned engine location, supersedes the prior
published version of the same `sourceKey`, and enables a retrieval allowlist containing only current
published mappings. Existing documents manually uploaded to the Workspace remain eligible only until the
first managed publish; afterward they are filtered rather than deleted. This is source/version governance,
not page/table citation, authoritative claim validation, deterministic standard calculation or a retrieval
quality approval. PDF metadata preview passes only pages 1–4 to Docling with table-structure extraction
disabled; the complete original remains unchanged for draft storage and publication. It uses a bounded
125-second host operation around the 90-second local Docling pass and optional 25-second model pass, with a 155-second browser fallback; unrelated API operations
retain their 30-second default. RAGFlow remains usable for C2 preview/retrieval but does not support product-side C3.1
publication. Publication now preflights the configured Workspace against the AnythingLLM workspace list,
accepts the pinned runtime's location/title-only upload response, and reconciles an exact existing managed
document through `update-embeddings` on retry instead of uploading a duplicate. The current engine target can
be corrected without re-entering its private Key; changing engines still requires a new Key. Retrieval also
accepts the pinned runtime's empty optional `chunkSource` when a non-empty managed title is present, while
rejecting candidates without either identity. C3.1B / E1.6 upgrades the local catalog from v1 to v2 with
exact revisions, a durable pre-mutation `publish_pending` fence and a permanent `governanceEnabled` flag.
After the first managed publication attempt passes local/Workspace read-only preflight, zero current
published versions return zero candidates and never restore the C2 legacy path for manual/unknown workspace
documents. Admin-only, CSRF- and revision-protected lifecycle actions can delete an unpublished draft with
content-object reference-count garbage collection; published/superseded versions are first persisted as
withdrawn, then detached from their exact Workspace, globally deleted from AnythingLLM and checked again.
Incomplete cleanup stays `cleanup_pending`/`cleanup_failed` and is retryable from the saved exact mapping;
active publication/retrieval/cleanup bindings prevent silent engine or Workspace retargeting.
Current published versions support exact synchronization checks and hash-verified index rebuilds; ambiguous,
manual or unrelated documents are never guessed or deleted. Rebuild alone may reconcile one unique
managed-title/filename-prefix commit-unknown candidate; exact cleanup never adopts it. Wife access remains read/download-only. These
operations do not erase backups, snapshots, prior downloads or unknown engine documents, do not manage
RAGFlow, and do not add citation locators or a background queue. Existing turns are not rewritten. The
fixed ARM64 AnythingLLM publish→retrieve→check→rebuild→withdraw→retry attended canary is still pending. A dedicated
digest-pinned AnythingLLM Compose profile is available, but neither engine is an
implicit `alpha:web` dependency. See
[the current selection ADR](adr/local-knowledge-engine-selection.md) and
[the initial RAGFlow evaluation](adr/ragflow-knowledge-engine-selection.md).

- The local Alpha catalog is code-owned. The Qwen default destination is
  `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions`; an optional strictly
  validated workspace ID changes it only to
  `https://{workspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions`. The UI
  cannot set an arbitrary URL or header for any provider. MiniMax, Qwen, GLM and Kimi use the common
  bounded Chat Completions subset, provider-specific disabled/low-thinking controls, no streaming
  or tools, and strict local output validation. One request snapshots exactly one provider; an
  error uses the local fallback and never calls another vendor. MiniMax additionally uses a fixed
  low temperature plus a complete output-shape example because its selected M3 Chat path has no
  protocol-level JSON Schema guarantee; only a whole documented thinking wrapper or whole JSON
  fence may be removed before the same strict schema validation. A JSON parse/schema mismatch may
  trigger exactly one same-provider format-repair attempt inside the original timeout; the rejected
  body is neither replayed into the prompt nor persisted, validation stays strict, and a second
  mismatch uses the local fallback without switching vendors.

- OpenAI documents the pinned `gpt-5.4-mini-2026-03-17` snapshot as supporting
  the Responses API and Structured Outputs. The repository-owned approval is
  deliberately narrower: fixed endpoint, no tools or streaming, `store: false`,
  one code-reviewed public synthetic input, strict output validation, and an
  isolated test-only live-key profile. Each protected GitHub Environment approval
  creates a new campaign with at most one call and requires
  `GITHUB_RUN_ATTEMPT=1`; a different call requires a new dispatch and approval.
  The evidence binds commit/run/attempt/kill epoch plus fixture and request-contract
  digests without retaining prompt or answer text. The private repository currently
  lacks the required protected-main/Environment approval controls, so that protected
  synthetic-smoke execution is blocked and has no accepted green. `openai-default` /
  `provider_default` are descriptive attestations, not a data-residency or retention approval for
  family data, and
  request `store: false` is not evidence of Project/Organization zero retention.
  See the
  [fixed-synthetic cloud-smoke runbook](runbooks/openai-synthetic-cloud-smoke.md).

- Alibaba Cloud short-sentence ASR uses an HTTPS binary upload with a short-lived
  NLS token and a region-specific endpoint. The adapter accepts only the documented
  short-audio formats, sample rates, duration, and size limits.
- Alibaba Cloud OCR uses the `2021-07-07` SDK and `RecognizeGeneral` with binary
  JPEG/PNG input. It is selected only at startup, requires dedicated credentials and independent
  family-data approval, and every Web request requires disclosure consent. PDF/BMP bytes are rejected
  before the cloud adapter and there is no automatic provider fallback.
- The Alpha's default `macos-vision-ocr` adapter sends source bytes only to an `xcrun swift` child over
  stdin with a sanitized environment. It accepts JPEG/PNG and renders at most 20 PDF pages in memory at
  200 DPI; it neither reads embedded PDF text nor persists rendered pages. Local OCR means the original
  file and rendered pages stay on that Mac. It does **not** mean an explicitly requested semantic step
  is local: bounded recognized lines are sent to the currently selected cloud generation provider only
  after separate per-request consent.

- `RawDocument v1` is a separate provider-neutral document boundary, not an extension of the ASQ-3
  business candidate schema. It accepts one inline PDF/JPEG/PNG, preserves contiguous pages, canonical
  reading-order text/table elements, cells/spans/header flags, normalized top-left locations, and only
  upstream-compatible confidence. It carries no provider-native graph, original filename, product
  identity, document kind, form, command, or storage destination.
- The initial `docling-serve` adapter accepts at most 20 MiB, bounds the JSON response at 32 MiB and the
  normalized document at 100 pages, and calls only `http://127.0.0.1:5002/v1/convert/file` by default
  or the same exact path on a numeric IPv4/IPv6 loopback coordinate. It posts a fixed non-user filename,
  requests JSON, `do_ocr=true`, `ocr_preset=rapidocr`, `ocr_lang=ch`, accurate table mode, placeholder
  image export, and abort-on-error. Redirects, credentials, remote document URLs, partial results,
  invalid geometry/tables, oversized output, timeout, and cancellation fail through fixed errors.
  Source bytes cross the Node/sidecar process boundary but do not leave the device according to this
  adapter contract. The product-level ASQ source remains capped at 8 MiB and its existing
  filename/MIME/signature admission still applies.

- The repository-owned sidecar profile pins Docling Serve CPU `v1.32.0` by immutable digest
  `sha256:576fc2074ac77bcfbf3fe27633aa0dd89b452a170b2cd31689c8751e94d60f7a`, publishes
  only host `127.0.0.1:5002` to container port `5001`, gives it a dedicated bridge network, no
  product credential/host source
  volume, a read-only root plus tmpfs, and disables UI, remote services, plugins, custom model
  configuration and artifact storage. `alpha:docling:up` waits for `/ready` and a generated in-memory
  non-PII PNG conversion; `doctor`, `canary`, and `down` are explicit attended commands. The bridge is
  not an outbound firewall; local-only processing instead depends on disabled remote/plugin/custom
  paths and a request that contains no remote URL. Image pull is
  an operator setup action. A document request never installs, pulls, downloads models, fetches a URL,
  or retries. On 2026-09-11 these controls also reached the actual pinned sidecar with the non-PII
  canary described above; that proves minimum request/response interoperability only.

- The app-internal compatibility bridge now projects ordered RawDocument text/table evidence into the
  existing deterministic ASQ mapper and optional evidence-grounded understanding pass for the exact
  ASQ preview route. It remains transient, retains source element/cell associations, has no repository
  authority, and is not a generic Business Schema. `docling_local` is independently selected in the
  owner-only vault; applying the selection does not parse a file. Each recognition may separately ask
  whether bounded recognized evidence can reach the currently selected generation provider. Docling
  failure is labeled and invokes local Vision once, never another cloud parser. Synthetic evidence
  preserves `[60, 50, 50, 40, 40]`; health-exam shapes remain zero ASQ candidates/`unknown` inside that
  ASQ-specific mapper.

- A separate `child-health-exam/v1` Business Schema mapper consumes the same transient OCR or
  RawDocument evidence for the health preview. Its code-owned aliases, types, units and bounds cover
  exam date, month age, height/length, weight, head circumference, tooth count, printed assessment and
  follow-up date. The selected generation provider may map unregistered synonyms only after
  per-request recognized-text consent and literal evidence checks. The original never enters that
  generation request. A later explicit, source-reviewed save may persist the corrected source/fields;
  new ordinary conversation requests may receive only the latest confirmed exam date, age, height,
  weight and optional head circumference/tooth count. Filename, source, assessment, follow-up date,
  parser evidence, drafts and inactive records stay out of generation input.

- Direct Qwen document parsing is provider ID `qwen-document-ocr`, fixed model `qwen3.5-ocr`, and the
  `key_information_extraction` task. The image endpoint is fixed to
  `https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`; a validated
  workspace ID derives only the fixed
  `https://{workspaceId}.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`
  endpoint. The image composition applies a conservative product limit of 7 MiB to one
  JPEG/PNG so its encoded image, schema, and envelope remain within the adapter's 10 MiB request
  budget; this is not a Qwen published maximum. KIE uses a flat code-owned schema with
  `document_type`, `document_title`, and stable business-semantic snake-case field keys such as
  `assessment_date`, `communication_score`, and `personal_social_result`. Schema values use concrete
  Chinese field descriptions, require the exact type ID or `unknown`, request the title verbatim,
  require numeric-only scores, result wording without a score, and `null` when missing;
  the built-in message content contains only the admitted source. Missing/extra keys are safe, and each expected field is normalized and
  validated independently so one bad field remains missing without discarding unrelated valid
  suggestions. Narrow local normalization covers scalar strings, printed Chinese/English result wording,
  dates, and questionnaire-month expressions before the existing type/range/allowlist checks. For the
  observed PDF response drift, both score and result may be recovered from either same-domain scalar
  only when the complete raw contains exactly one bounded numeric token and one unambiguous result
  phrase; both retain that raw as provider-attested evidence. Multiple numbers, no phrase, or conflicting
  phrases remain missing, and a result is never calculated from thresholds. An interval may be recovered
  only from one unique month-qualified number in the title. Its response has no field bounding boxes or independently grounded quotes, so the adapter
  reports `page=1` for a single image and `page=null` for PDF, explicitly unavailable coordinates, and
  only the raw returned value as provider-attested evidence.
  The provider-neutral `recognizedText` is the deduplicated corpus of bounded Responses auxiliary
  `processed_text`, those values, and the returned title, not an independent check against source
  pixels. `processed_text` may merely render fenced KIE JSON; it is not guaranteed full-document OCR
  and cannot replace per-field evidence validation. The PDF composition
  accepts one report PDF up to 8 MiB and posts its original bytes to the fixed public or workspace
  `/compatible-mode/v1/responses` endpoint as fixed-name `asq3-report.pdf`
  `input_file.file_data` with a `data:application/pdf;base64,...` value and `store:false`. It sends no
  user filename and creates no rendered page, OSS object, public URL, provider file resource, or local
  temporary file. Invalid wrappers/envelopes still fail closed; extra destinations and inferred zones are not
  executed or persisted. The parser reuses the
  configured Qwen credential and
  `approvedForFamilyData` review, but has selection and per-request original-byte consent separate from
  chat and legacy OCR. Failure may invoke only geometry-aware local Vision in the same request; it
  never resends the source to another cloud or automatically invokes the selected chat model. See the
  official
  [Qwen-OCR API reference](https://help.aliyun.com/en/model-studio/qwen-vl-ocr-api-reference) and
  [model guide](https://help.aliyun.com/en/model-studio/qwen-vl-ocr). The native PDF branch additionally
  follows the [Responses API reference](https://help.aliyun.com/en/model-studio/qwen-api-via-openai-responses)
  subject to the documented interoperability caveat below.
  Automated verification uses injected transport and synthetic fixtures. A separately attended,
  non-PII live canary confirmed that the public endpoint/API key accepted the official minimal
  image-only and image-plus-text shapes; it also showed the former opaque 26-key schema returning an
  empty `kv_result`, while semantic keys extracted the synthetic ASQ-3 date and five scores. No user
  report was sent. This verifies public request-shape interoperability, not production approval or real
  family-report end-to-end quality.
  On 2026-09-11, a separate attended non-PII synthetic PDF canary exercised the exact Responses
  `file_data` plus semantic KIE envelope and returned HTTP 200. The complete application bridge
  classified `asq3_report` and produced all twelve candidates: 20 months, 2026-09-10,
  `60/50/50/40/40`, and five explicit `Above Cutoff -> on_schedule` results; every PDF evidence page
  was `null`. Later non-PII probing observed an empty score and same-domain result
  `60 Above Cutoff`, while `processed_text` rendered fenced KIE JSON; the bounded bidirectional recovery
  rules above accept only one-number, one-result raw values. Alibaba
  Cloud documents PDF Responses input through `file_url` and documents KIE/result schemas, but its
  current reference does not list PDF `file_data` or this exact combined envelope; the result is
  time-bounded Alpha interoperability evidence that may stop working upstream. The service
  cannot reliably preflight the documented ten-page limit for a non-`document_parsing` task, so an
  upstream rejection is sanitized and falls back to local Vision with the original PDF.
  Code may recognize an ASQ-3 summary title across bounded line breaks and full-width hyphens without
  trusting provider type. If type/title are unusable, routing requires at least one grounded month/date
  anchor plus reliable grounded scores from at least three distinct domains. Ordinary examinations,
  weaker structures, repeated fields from fewer domains, and malformed evidence remain `unknown`.

- The ASQ semantic matcher accepts only `asq3_report | unknown` and existing ASQ-3 fields; the separate
  health matcher accepts only `child_health_exam | unknown` and fields registered in
  `child-health-exam/v1`. The
  model never receives source bytes, file names, stable family/report coordinates, conversation history,
  tools, or a persistence destination. Code maps validated `asq3_report` results only to the logical
  `asq3_report_draft` form; `unknown` has no destination. Raw OCR lines, prompts, and raw model output are
  transient, the model cannot write the database, and an ordinary reviewed draft is saved only after a
  separate user action. A semantic failure retains deterministic OCR suggestions and manual entry. The
  request never retries through another generation provider. Health-exam extraction remains
  preview-only, but a separate explicit user action can save a reviewed encrypted draft for wife
  confirmation, retained history, descriptive measurement comparison and minimal latest-confirmed
  answer context.

The presence of adapter code, a vault entry, a successful connection test or credentials does not
approve any provider. In the default and production composition,
`GENERATION_PROVIDER_APPROVED_FOR_FAMILY_DATA`,
`ALIYUN_ASR_APPROVED_FOR_FAMILY_DATA` and `ALIYUN_OCR_APPROVED_FOR_FAMILY_DATA` remain false until the
applicable family-data review is dated and signed. The dynamic Alpha stores a per-provider reviewed
retention choice and explicit family-data approval in its local vault; that setting does not approve
ASR, OCR, another provider, another model, another household, or production use. Only the selected
supported provider receives a new semantic-analysis request. In Alpha.2, OpenAI remains excluded from
family-data generation and semantic analysis even when a vault entry exists or the local test action is
invoked; the adapter rejects the non-concrete region before emitting an upstream request. Conversation
generation separately binds one
provider/model at the first turn and may reuse only its own bounded same-provider history. Direct Qwen
document parsing has a third capability-scoped selection and reuses the existing reviewed Qwen entry;
it does not create a second parser approval. None of these paths changes another selection or retries
through another vendor implicitly.

The OpenAI smoke Project must use an independently scoped service-account key,
exact-model allowlist, hosted-tools denial, low request/token limits, and spend
alert/hard limit. Those controls authorize only the fixed public synthetic
campaign; they do not create a general real-family-data approval or replace the supervised Alpha's
per-run review. OpenAI exposes
Project retention, model permissions, rate limits, service accounts, spend alerts,
and hard spend limits as separate controls in its
[official Projects API](https://developers.openai.com/api/reference/typescript/resources/admin/subresources/organization/subresources/projects).

## Context

A real ASQ-3 summary report demonstrated a layout failure rather than a character-recognition failure:
local Vision recognized `60 / 50 / 50 / 40 / 40`, but returned the domain labels, scores, and printed
results as separate blocks. The old mapper searched for a score in the same text block as its domain,
so none of those otherwise correct digits became field candidates. Duplicate values also make naive
nearest-text or unordered model matching ambiguous.

Alibaba Cloud's Qwen3.5-OCR offers document parsing, table parsing, text localization, and
schema-described key-information extraction. This slice uses it behind a provider-neutral document
parser while retaining a strengthened local path. Cloud convenience must not blur three independent
choices: the conversation model, the document parser, and whether one particular family source may
leave the machine.

## Goals / Non-goals

**Goals:**

- Recover the ASQ-3 interval, assessment date, five domain scores, and explicitly printed zones from
  common summary-table layouts.
- Select document parsing independently from conversation generation while reusing the existing
  reviewed Qwen credential and `approvedForFamilyData` state.
- Require a fresh, truthful source-byte disclosure acknowledgement for each cloud parse.
- Validate the cloud result locally and route only a recognized ASQ-3 preview to the existing form.
- Fall back to geometry-aware local OCR in the same request without contacting a second cloud service.
- Optionally use one separately consented selected generation provider to match near-synonym labels in
  the bounded evidence corpus after either Qwen success or local fallback, without another OCR pass.
- Preserve manual correction, source review, separate draft save, and wife-only confirmation.

**Non-goals:**

- Generic document understanding, health-exam schemas, automatic persistence, medical conclusions,
  cross-cloud failover, or production enablement
- Proving live-cloud quality with a real family report during implementation

## Component Boundaries

- `packages/providers` owns a bounded document-parser port and the fixed Qwen3.5-OCR transport adapter.
  It accepts one admitted source plus a code-owned extraction schema and returns untrusted structured
  output. It has no repository, report lifecycle, chat history, tool, web, or routing capability.
- `apps/pilot-api` owns parser selection, family-data approval and per-request consent checks, exact
  source/media admission, timeout/cancellation, response validation, local fallback orchestration,
  closed document routing, candidate normalization, and content-free public failures.
- The local OCR mapper owns geometry normalization and row reconstruction. It groups bounded blocks by
  page and vertical overlap/proximity, preserves reading order, maps only high-precision ASQ-3 aliases,
  and retains otherwise unfamiliar label/score/result rows as evidence without assigning a field.
- The semantic document-understanding layer receives only the bounded evidence corpus after fresh
  recognized-text consent. It owns near-synonym proposals and conservative fusion, but has no OCR,
  source-byte, repository, route-selection, or persistence capability.
- Provider administration owns separate redacted chat and document-parser selections. The parser
  deliberately reuses the existing Qwen vault record, retention choice, and `approvedForFamilyData`
  review; original-source consent remains separately required for every parse.
- The Web UI owns the single canonical parser selector inside the ASQ-3 form, immediately before its
  OCR assistance card, plus the explicit recognition action, source-byte disclosure, parser/fallback
  provenance, empty-field-only prefill, manual edits, stale-response rejection, and review-reset
  behavior. The selector reads and mutates the provider-administration selection; it is not a second
  browser-owned selection.
- The ASQ-3 repository remains unaware of parser/OCR objects and accepts only the existing complete,
  spouse-reviewed draft command.

## Independent Capability Selection

Conversation generation and document parsing have separate selected-provider coordinates. Selecting
Qwen for chat MUST NOT select Qwen3.5-OCR; selecting Qwen3.5-OCR MUST NOT change a new or existing
conversation's provider/model binding. The current document-parser catalog contains one cloud entry:

```text
selection: qwen_ocr
provider:  qwen-document-ocr
model:     qwen3.5-ocr
purpose:   asq3_document_parser
```

The endpoint is code-owned as the default
`https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation` or, when a
validated Model Studio workspace coordinate is present, only
`https://{workspaceId}.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation`.
The browser cannot supply an
arbitrary model, base URL, redirect, header, task, or prompt. The parser reuses the Qwen API key,
workspace, retention choice, and `approvedForFamilyData` state already stored in the owner-only vault.
This is one reviewed Qwen provider/account configuration, but chat and parser selections remain
independent and the larger per-document source disclosure always requires fresh consent. Redacted state
must say which chat provider and document parser are selected and whether the parser is available.

The parser selector is presented in the ASQ-3 form immediately before the OCR assistance card rather
than as a detached provider-settings control. It always lists the local pipeline and the fixed
Qwen3.5-OCR candidate.
Unavailable Qwen remains visible but disabled and carries a specific redacted readiness reason, so a
missing option cannot be mistaken for an unsupported capability. The husband/admin can switch the
persisted selection there; the wife sees the same current selection as read-only. Switching selection
is configuration only: it performs no OCR, parsing, upload, save, or consent action. Saving, approving,
or testing the underlying Qwen entry likewise does not auto-select the parser.

Only the authenticated active husband/admin may configure the underlying Qwen entry or select the
document parser. Both active spouses may see non-secret status. The ordinary Qwen chat connection test
does not claim to verify document parsing. Parser contract regression uses only repository-owned
synthetic images through injected test transport. A separately attended interoperability canary may
use only non-PII synthetic or official public material and the configured public endpoint; neither
path reads a selected family file, retained source, OCR text, or database report.

## Local Alpha HTTP Projection

The existing provider-administration response adds `selectedDocumentParser` and a redacted
`documentParsers` catalog. The administrator changes only that coordinate with
`POST /pilot/v1/admin/document-parser-selection` and body `{ "parserId": "local_pipeline" |
"qwen_ocr" }`. This route does not accept a key, model, endpoint, task, prompt, or chat-provider
selection. The ASQ-3 form immediately before its OCR assistance card is the Web UI surface for this
route; it presents one canonical selector rather than duplicating a parser control under provider
cards. A successful change refreshes that same provider/status projection but does not call the
OCR-preview route.

`GET /pilot/v1/asq3-reports/ocr/status` adds a `documentParsing` projection with
`selectedParser`, `available`, `label`, `providerId`, `model`, `execution`, `sourceLeavesDevice`,
`supportedMimeTypes`, `maxInputBytes`, and fixed `fallbackParser=local_pipeline`. This projection
describes the selected document path independently of the existing OCR and recognized-text semantic
status blocks.

`POST /pilot/v1/asq3-reports/ocr-preview` retains the admitted `source`,
`cloudDisclosureConsent`, and `semanticAnalysisConsent` body fields. When `qwen_ocr` is selected, the
parser request requires `cloudDisclosureConsent=true`. After Qwen succeeds or the same action falls
back locally, the bounded provider/local evidence may be sent once to the selected generation provider
only when `semanticAnalysisConsent=true` and its approved configuration is available. Unsupported
media/size or absent source consent remains local; neither branch starts a second OCR/parser or sends
source bytes to the generation provider. The response adds
`documentParsing{selectedParser,appliedParser,status,failureCode}` so the browser can distinguish direct
Qwen application from local fallback without exposing upstream diagnostics. Field mapping source
`document_parser` identifies accepted Qwen candidates, while fused mappings distinguish direct,
semantic, agreement, and conflict states. Mapper/analysis versions are `asq3-ocr-mapper-v2` and
`local-document-understanding-v3` for this contract.

When the result is a local fallback, the browser maps `failureCode` through a fixed safe allowlist for
authentication, rate limit/quota, timeout, upstream rejection/unavailability, invalid structure,
configuration, size, capability, and missing-consent categories. Unknown codes become one generic
cloud-failure label. It never renders the provider response body, message, request ID, or arbitrary
server text.

## Cloud Parser Request

Selection, local preview, ordinary report save/edit, and lifecycle operations do not call the parser.
An authenticated spouse must explicitly start smart recognition. Before sending a family source, the
browser displays the exact selected parser/model, states that the original report bytes will leave the
Mac, and obtains an acknowledgement scoped to that request. It is not remembered across files,
retries, sessions, or browser reloads.

The local Alpha composition admits one JPEG/PNG image of at most 7 MiB or one PDF within the report
feature's 8 MiB source limit. The image limit keeps its Base64 data URL, extraction schema, and envelope
within the adapter's 10 MiB request budget; neither product limit is a claim about Qwen's published
maximum. Images use the native DashScope multimodal-generation endpoint. PDFs use the public or
validated-workspace OpenAI-compatible `/responses` endpoint and send the original admitted bytes as
`input_file.file_data` with MIME `application/pdf` and the fixed provider-visible filename
`asq3-report.pdf`. The user's filename never enters that request. No PDF page is rendered for cloud
disclosure, and no OSS object, public URL, provider file resource, or local temporary file is created.

Both branches use model `qwen3.5-ocr`, the built-in `key_information_extraction` task, and the same flat
semantic result schema. The PDF request additionally fixes `store=false`. Alibaba Cloud documents PDF
input through Responses by `input_file.file_url`, and documents KIE/result schemas, but does not publish
a complete example for the exact `file_data` plus PDF KIE combination. It documents at most ten PDF
pages for a non-`document_parsing` task. The service cannot currently preflight page count reliably, so
an upstream page-limit rejection enters the ordinary sanitized local fallback. A supervised 2026-09-11
non-PII synthetic PDF canary returned HTTP 200. Through the complete application bridge it classified
`asq3_report` and returned all twelve candidates: interval 20 months, date 2026-09-10, scores
`60/50/50/40/40`, and five explicit `Above Cutoff` results normalized to `on_schedule`. Every PDF
evidence page was `null`. This is an Alpha interoperability observation that may stop working as the
upstream implementation changes, not a production compatibility promise.

The service revalidates the source signature, declared media type, size, parser capability, selected
configuration, active authority, the reused Qwen `approvedForFamilyData` state, and consent immediately
before transport. The JPEG/PNG message contains the admitted image and one fixed, code-owned
instruction requesting a faithful, reading-order transcription of all visible page text without
summary or invention; this is part of the existing single KIE request, not a second OCR call. Its
bounded response `text` may join the provider-attested evidence corpus. The PDF message contains only
the fixed-name PDF data and receives no corresponding full-transcription instruction. A code-owned
ASQ-3 result schema and bounded decoding parameters stay in the fixed built-in KIE task configuration.
Schema descriptions use concrete Chinese ASQ-3 field wording, require the exact code-owned type ID or
`unknown`, request the title verbatim, require numeric fields to contain only the number, require result
fields to contain the result without a score, and require `null` when a field is missing; they are not
model-owned destinations. The request excludes the user file name, household/member/report coordinates,
existing profile/report data, conversation history, tools, web access, persistence commands, and
arbitrary destinations.

Exactly one Qwen document-parser request is admitted for one user action. The image branch uses the fixed native
DashScope endpoint; the PDF branch uses the fixed Responses endpoint and `store=false`. Both use the
fixed `key_information_extraction` task, a 90-second parser timeout, and a completely flat code-owned
result schema. The wire keys are `document_type`, `document_title`, and stable readable
business-semantic snake-case aliases derived from the twelve caller fields, such as
`questionnaire_interval_months`, `assessment_date`, `communication_score`, and
`personal_social_result`. An initial design used 26 opaque `fNNN_value`/`fNNN_evidence` keys, but an
attended non-PII canary returned an empty `kv_result` for that schema; the semantic aliases returned the
synthetic ASQ-3 date and five scores. The browser or model cannot choose the schema or add a nested
destination or command. A request snapshots its adapter/configuration; later admin changes affect only
later work. Redirects to non-allowlisted origins, parser repair calls, and another OCR/parser-cloud
fallback are forbidden. One additional selected-provider semantic request is permitted only under its
own fresh recognized-text disclosure; it receives no source bytes and is not a parser retry.

## Parsed Result Contract

The provider result is untrusted. Its strict local projection contains only:

- document kind `asq3_report | unknown`;
- one supported questionnaire interval and assessment date when present;
- the five canonical domain scores;
- the five source-printed result zones when present; and
- one bounded raw field value used only as provider-attested evidence for each accepted field, with
  `page=1` for a single admitted image, `page=null` for PDF, and `bbox=null`;
- a bounded `recognizedText` evidence corpus assembled locally by merging bounded image response
  `text` when present, bounded auxiliary `processed_text`, raw field values, and the returned title,
  then deduplicating normalized text; and
- bounded provider metadata needed to describe the selected adapter/model, without raw request IDs or
  response bodies.

The built-in KIE response may represent scalar values as strings. The adapter permits only bounded,
documented scalar normalization such as `"60" -> 60` for a numeric field and `"null" -> null`; the
ASQ-3 bridge additionally normalizes bounded questionnaire-month/date forms and printed Chinese/English
result wording into the existing local enums. The PDF canaries exposed provider drifts in both
directions: a combined score scalar such as `"60 Above Cutoff"`, or an empty score with the combined
value in the same domain's result field. The bridge may recover both score and result from either raw
scalar only when that single raw string contains exactly one bounded numeric token and exactly one
unambiguous allowlisted result phrase. Both candidates retain the complete raw string as
provider-attested evidence. Multiple numbers, no result phrase, or conflicting result phrases are
rejected; it does not calculate a zone from thresholds. Likewise, a missing/unusable questionnaire interval may be recovered only from exactly one
month-qualified number in the returned document title. Multiple numeric tokens, multiple result phrases,
or multiple month-qualified values are ambiguous and remain missing. Each expected field then independently satisfies its code-owned
type, range, allowlist, calendar, and literal-consistency checks. Missing and extra keys are safe:
unknown keys are ignored, while a missing, overlong, malformed, unsupported, or out-of-range expected
field becomes a missing suggestion without discarding other valid fields. Invalid response envelopes,
ambiguous/multiple `kv_result` wrappers, or a structurally unusable KIE result still fail the parser as
a whole. The service never calculates a zone from a score or infers a missing field from baby profile
data, file names, model knowledge, or another report.

The adapter strictly parses `ocr_result.kv_result`; it does not treat ordinary prose or a chat-style
JSON-schema response as the built-in task result. Direct key-information extraction does not become
authoritative merely because it is structured. The image response may additionally contribute bounded
`text` created by its fixed transcription instruction. The PDF Responses envelope may contribute only
bounded `processed_text`, title, and accepted KIE scalars to the provider-attested evidence corpus. A live
response showed that it may merely be a fenced rendering of the KIE JSON rather than full-document OCR.
The PDF path does not promise a complete transcription, replace KIE field validation, or become
independent pixel evidence. Its candidates have cloud-parser provenance and remain
visibly unconfirmed. The built-in KIE result does not provide source coordinates or a separately
grounded quote: the application therefore retains the raw returned scalar as provider-attested
evidence, applies code-owned literal consistency after local normalization, fixes a single-image page
to `1`, reports PDF page as `null`, reports `bbox=null`/coordinate space unavailable, and never fabricates a page box or converts
model confidence into OCR correctness. Because both candidate and evidence originate in the same KIE
field, this is not independent pixel-level proof that the value appears in the image. The user resolves
that final visual check against the retained original.

Code, not the provider, maps a validated `asq3_report` to the logical `asq3_report_draft` form. Routing
does not depend on the provider's type claim alone. A normalized ASQ-3 summary title is sufficient even
when split across a small bounded line window or written with a full-width hyphen. If type/title cannot
identify the report, a strong-structure fallback requires at least one grounded anchor
(`questionnaireIntervalMonths` or `assessmentDate`) plus grounded, individually validated scores from
at least three distinct canonical domains. Repeated fields from one domain do not increase that count.
An ordinary health examination, weak structure, or malformed/ungrounded evidence remains `unknown` and
has no destination. Returning every required field may populate empty controls, but it never executes a
save command.

## Geometry-aware Local Fallback

The local Vision adapter already returns page-qualified bounds. Before deterministic mapping, the API
normalizes those bounds and reconstructs table rows by page, vertical overlap/center tolerance, and
left-to-right order. A rebuilt row may therefore resemble:

```text
沟通 | 60 | 高于界值
粗大动作 | 50 | 高于界值
精细动作 | 50 | 高于界值
解决问题 | 40 | 高于界值
个人-社会 | 40 | 高于界值
```

The mapper retains the original block locations and recognition confidence while admitting only
supported fields. It applies NFKC, punctuation, and bounded decorative-suffix normalization to a small
high-precision alias set for current ASQ-3 wording such as `20个月ASQ-3信息汇总`, `完成问卷日期`, and
documented variants of the five domains. Broad isolated terms such as language, movement, cognition,
learning, or adaptation are not deterministic aliases. Duplicate scores remain associated with their
reconstructed row instead of being matched globally. A same-row unfamiliar label plus one unambiguous
score and optional printed result is retained as evidence for semantic matching but remains unmapped by
deterministic rules.

An image that exceeds 7 MiB, a PDF that exceeds 8 MiB, or another unsupported source is not sent
partially; it uses local OCR/manual entry. The service cannot currently preflight PDF page count
reliably; an upstream page-limit rejection is sanitized before the original PDF uses local fallback.
When an explicitly requested Qwen call cannot produce an accepted preview,
the same request may invoke only this local OCR path as its OCR/parser fallback. This does not disclose
source data to another OCR processor.
The public result records
that the cloud parser failed using a fixed category and that local OCR supplied the shown candidates.
It does not silently label the fallback as Qwen success. If the user also granted fresh recognized-text
semantic consent and the selected generation provider is available, the bounded fallback corpus may
enter one semantic matching call; otherwise it remains local. Manual entry remains available if local
OCR or semantic matching fails.

## Candidate Merge and Browser Behavior

Cloud-parser and local-fallback candidates form a validated direct baseline under the existing ASQ-3
field schema and review boundary. The semantic stage may fill a missing direct field, mark an equal
value as agreement, or surface a mismatch as an unresolved conflict; a missing or failed semantic
result preserves the direct value. Direct fields from an initially `unknown` Qwen classification stay
latent unless grounded semantic evidence establishes `asq3_report`. The model never chooses a route or
storage destination.
The Web UI:

1. rejects results from an earlier source, identity, session, draft version, or request generation;
2. fills only currently empty fields;
3. labels each candidate and the overall attempt with its actual source;
4. leaves missing or invalid fields for manual entry;
5. clears the source-review acknowledgement after every analysis or field/source change; and
6. requires the spouse to inspect the original before the ordinary draft save request.

A later manual retry is a new request with fresh consent. The product does not cache cloud success or
reuse parser output for another source. All fused results remain preview-only and require manual source
review before the separate draft-save command.

## Failure, Privacy, and Observability

Source bytes, base64 bodies, parser prompts, raw provider responses, OCR blocks, reconstructed rows,
candidate evidence, and extracted family values remain request-local. They must not enter PostgreSQL,
browser persistence, cache APIs, logs, metrics, traces, or public errors. Provider-side processing and
retention are governed by the exact account/region terms reviewed by the operator; endpoint naming is
not residency proof.

Public outcomes are fixed categories such as parser unavailable/not consented, unsupported
media, authentication failure, rate limit, timeout, upstream unavailable, response invalid, local
fallback used, and local fallback failed. They contain no provider message, request ID, file name,
field value, stable family coordinate, or source excerpt. Content-free counters and latency buckets may
record provider ID, parser outcome, fallback outcome, document-kind category, and candidate count.
The Web UI renders only the fixed local label for an allowlisted `failureCode`; an unexpected code is
collapsed to a generic cloud-parse failure.

Cancellation and timeouts release source/response buffers. No asynchronous job, retry queue, webhook,
or durable extraction history is introduced.

## Verification and Rollout

Automated verification uses only repository-owned synthetic ASQ-3 images/PDFs, injected Qwen transport,
and local OCR fixtures. It covers the real layout shape that previously separated labels and duplicate
scores, semantic-key request shape, image transcription evidence, partial/extra/malformed field handling,
strict envelope validation, independent chat/parser selections, consent, one-parser-call behavior,
local fallback, optional one-provider semantic fusion, no-write
behavior, and stale responses. It must not upload the user's screenshot or another real family report
to Alibaba Cloud.

Regression fixtures also cover the compatibility shapes observed with a real scanned layout without
retaining that report or its contents: bounded auxiliary `processed_text`, exact type-ID/unknown schema
wording, numeric-only/result-without-score/null field instructions, verbatim-title guidance,
split-line/full-width-hyphen titles, bidirectional combined score/result recovery, and the strong
structural fallback. Additional anonymous fixtures cover NFKC/punctuation/decorative-suffix aliases,
high-precision synonyms, unfamiliar same-row evidence forwarded to semantic matching, direct/semantic
agreement and conflict, and rejection of broad labels or multi-number ambiguous rows.
Negative fixtures keep an ordinary health examination, fewer than three distinct grounded domain
scores, no month/date anchor, repeated-domain scores, and invalid evidence routed to `unknown`.

The feature remains limited to the loopback supervised Alpha. Its completion does not set
`productionReady=true`, approve Qwen for family data, establish residency/retention, support health
reports, or close production OCR/document-ingestion gates. Injected transport proves the local wire
contract only. On 2026-09-10, one separately attended live canary used only synthetic/official public,
non-PII material: the public endpoint/API key accepted the official minimal image-only and
image-plus-text requests, and a semantic-key KIE request returned the synthetic ASQ-3 date and five
scores. That evidence verifies this public request envelope and explains the opaque-schema
interoperability fix; it does not evaluate the user's report, establish real family-report end-to-end
quality, or authorize production use. On 2026-09-11, a second attended non-PII synthetic canary sent a
PDF data URL through `input_file.file_data` to Responses with the semantic KIE schema and `store=false`;
the complete bridge classified `asq3_report` and returned all twelve candidates: 20 months,
2026-09-10, `60/50/50/40/40`, and five explicit `Above Cutoff -> on_schedule` results, with every
PDF evidence page `null`. Later non-PII probing also observed an empty score with
`60 Above Cutoff` in the same-domain result field, and `processed_text` as fenced KIE JSON rather than
full OCR; the conservative bidirectional recovery described above accepts only the one-number,
one-result form. Alibaba Cloud does not document that exact PDF KIE envelope, so the
result is only observed Alpha interoperability and may cease to work upstream.

## Migration Strategy

No family-data schema migration is needed because parser results are transient and the only persistence
command is the existing ASQ-3 draft save. The owner-only vault gains only a document-parser selection
that defaults to the local pipeline when reading the prior version; it does not add a second credential
or approval. Existing Qwen secret, chat selection, and OCR startup configuration remain unchanged.

## Alternatives and Trade-offs

### Keep expanding deterministic aliases

Rejected as the only fix. It cannot reliably reconstruct which of several identical numeric blocks
belongs to each table row. Geometry-aware local reconstruction is still valuable as fallback.

### Reuse the currently selected chat model without separate semantic consent

Rejected. Chat/document parsing and recognized-text semantic matching have different payload,
retention, and disclosure properties. The selected generation provider may be used only for the bounded
semantic stage after a fresh per-request acknowledgement; parser selection or source-byte consent must
not silently authorize it.

### Retry another cloud parser after Qwen failure

Rejected. It would disclose the same family source to another processor without a new decision.

### Trust structured extraction and save immediately

Rejected. Schema-shaped output can still be wrong. Manual source review and the existing lifecycle are
the product authority boundary.

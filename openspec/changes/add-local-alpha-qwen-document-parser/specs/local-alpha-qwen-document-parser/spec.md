## Purpose

Define an independently selected Qwen3.5-OCR document parser that may extract transient ASQ-3 form
suggestions from an explicitly disclosed source, with strict local validation, same-request local OCR
fallback, code-owned routing, and persistence only through the separately reviewed report workflow.

## ADDED Requirements

### Requirement: Document parsing MUST be independently selected from chat

The local Alpha MUST expose document parsing as a capability distinct from conversation generation and
the existing OCR-provider mode. Its current cloud parser catalog MUST contain only the code-owned
`qwen-document-ocr` entry and fixed `qwen3.5-ocr` model/endpoint coordinate. The browser MUST NOT
supply an arbitrary model, URL, redirect target, header, built-in task, prompt, or fallback provider.

The parser MUST reuse the existing owner-only Qwen credential, workspace coordinate, retention choice,
and `approvedForFamilyData` state. It MUST NOT add or imply a second parser-specific approval. Selecting
Qwen for conversation generation MUST NOT select Qwen document parsing, and selecting the document
parser MUST NOT alter an existing or new conversation's provider/model binding. Reused provider review
MUST NOT remove the parser's separate selection, request, provenance, or fresh original-source consent.

Only the authenticated active husband/admin MUST be able to mutate the reused Qwen configuration or
select the parser. Both active spouses MAY view redacted parser state, which MUST NOT return a full or
partial key, provider response body, or upstream request ID. The existing synthetic Qwen chat
connection test MUST NOT be represented as a document-parser test; automated parser verification MUST
use the repository-owned injected-transport contract tests. A separately attended live
interoperability canary MUST remain subject to the non-PII boundary specified below.

The ASQ-3 form MUST expose the canonical document-parser selector in the upload/recognition area,
immediately before the OCR assistance card where recognition is started. It MUST be backed by the same
persisted provider-administration selection state and route; the browser MUST NOT maintain a second
parser selection. The local and Qwen choices MUST remain visible even when Qwen is unavailable, and an
unavailable Qwen choice MUST be disabled with an accurate, non-secret reason such as missing
configuration or family-data approval. The husband/admin MAY change this selection in place; the wife
MUST see the current selection and availability as read-only. Saving, approving, or testing the reused
Qwen configuration MUST NOT implicitly select Qwen document parsing.

Changing the parser selection MUST only affect later explicit recognition requests. Merely opening
the selector, changing it, or saving the selection MUST NOT start OCR, parse a document, upload source
bytes, or consume source-disclosure consent.

#### Scenario: Qwen is selected only for chat

- **WHEN** Qwen conversation generation is configured, approved, and selected but document parsing
  remains on the local pipeline
- **THEN** a document action does not call Qwen3.5-OCR and the chat selection remains unchanged

#### Scenario: Parser selection changes

- **WHEN** the administrator selects Qwen3.5-OCR for documents or changes chat selection
- **THEN** only the explicitly changed capability uses that new selection on later requests, while an
  in-flight request remains bound to its admitted snapshot

#### Scenario: Wife views parser settings

- **WHEN** the active wife requests provider administration state
- **THEN** she may see the fixed parser identity and redacted readiness but cannot retrieve secrets or
  mutate, test, or select it

#### Scenario: Administrator selects a parser beside the upload action

- **WHEN** the active husband/admin changes the parser in the ASQ-3 form before its OCR assistance card
- **THEN** the one persisted provider-administration selection is updated for later explicit
  recognition requests, while no OCR, parsing, source upload, or report save starts

#### Scenario: Cloud parser is unavailable

- **WHEN** the Qwen entry is missing a usable configuration or family-data approval
- **THEN** the ASQ-3 card still shows Qwen3.5-OCR as a disabled choice with a non-secret reason and
  keeps local parsing available

#### Scenario: Qwen configuration is saved

- **WHEN** the administrator saves, approves, or connection-tests the reused Qwen provider entry
- **THEN** the current document-parser selection remains unchanged until the administrator explicitly
  changes it in the ASQ-3 card

### Requirement: Each cloud parse MUST require explicit source-byte disclosure

Selecting or previewing a source, saving/editing a report, changing provider settings, or performing a
report lifecycle action MUST NOT invoke the document parser. An authenticated active spouse MUST
explicitly request parsing and acknowledge for that exact request that the original source bytes will
leave the local machine for the selected Qwen3.5-OCR service.

Consent MUST begin unacknowledged for every new source, retry, session, and browser request generation.
Immediately before transport, the service MUST revalidate active authority, selected parser,
the reused Qwen family-data approval, media signature/type/size, and request consent. The cloud
request MUST exclude the file name, stable family/member/report coordinates, existing profile/report
data, conversation history, tools, web access, persistence commands, and model-owned destinations.

One explicit action MUST make at most one Qwen document-parser request. It MUST NOT follow a provider
redirect, make a parser repair request, or send the source to a second OCR/parser cloud after any
failure. The same action MAY later make at most one separately disclosed recognized-text semantic
request under the semantic-prefill contract; that request MUST NOT contain source bytes or count as a
second OCR/parser attempt.
The fixed parser operation MUST use a 90-second timeout; a timeout MUST end that cloud attempt and MAY
enter only the same-request local fallback described below.

The local Alpha composition MUST accept only one JPEG/PNG image of at most 7 MiB or one PDF within the
report feature's 8 MiB limit. An over-limit source or another unsupported source MUST NOT be sent
partially, rendered and disclosed, relabelled, or exposed through a temporary public URL; it MUST remain
on the local OCR/manual path. The PDF branch MUST send the admitted original bytes directly to the fixed
public or validated-workspace `/compatible-mode/v1/responses` endpoint as an
`input_file.file_data` `data:application/pdf;base64,...` value with the fixed filename
`asq3-report.pdf`, model `qwen3.5-ocr`, and `store=false`. It MUST NOT send the user's filename or create
an OSS object, public URL, provider file resource, or local temporary file.

The service cannot currently preflight PDF page count reliably. A PDF rejected by Qwen for the
documented at-most-ten-page limit of a non-`document_parsing` task MUST expose only a sanitized failure
category and MAY enter local fallback with the original PDF. It MUST NOT retry, switch task, render and
upload pages, or call a second cloud provider.

#### Scenario: User consents to one cloud parse

- **WHEN** an active spouse explicitly submits one admitted ASQ-3 source with fresh source-byte consent
  and the selected parser can load the configured, approved Qwen entry
- **THEN** the service may send that source to exactly one snapshotted Qwen3.5-OCR adapter and does not
  treat the consent as permission for another file or retry

#### Scenario: Consent is cancelled

- **WHEN** the spouse declines or cancels the source-byte disclosure prompt
- **THEN** no family source byte reaches Qwen or another cloud provider and local/manual recognition
  remains available

#### Scenario: Synthetic parser contract verification runs

- **WHEN** automated verification exercises the parser through injected transport
- **THEN** it uses only a repository-owned synthetic fixture and never reads or transmits a selected or
  retained family source

#### Scenario: A PDF is selected and disclosed

- **WHEN** the spouse requests recognition for an admitted PDF, provides fresh original-file consent,
  and the configured Qwen parser is available
- **THEN** exactly one fixed-name PDF data URL is sent to the fixed Responses endpoint with `store=false`,
  while no user filename, rendered page, OSS/public URL, persistence command, or second OCR/parser
  cloud request is sent

#### Scenario: Qwen rejects a PDF page count

- **WHEN** the Responses operation rejects an admitted PDF because the service cannot preflight and the
  document exceeds the upstream page limit
- **THEN** the application returns only a safe failure category, uses the original PDF for local Vision
  fallback, and makes no repair, task-switch, rendered-page, or second-cloud request

### Requirement: Qwen output MUST remain a bounded, untrusted ASQ-3 preview

The Qwen adapter MUST use the fixed `key_information_extraction` task through the native DashScope image
endpoint or the OpenAI-compatible Responses PDF endpoint, strictly parse its `ocr_result.kv_result`,
and apply a code-owned ASQ-3 extraction contract. The KIE
`result_schema` MUST be a completely flat map containing only `document_type`, `document_title`, and
stable code-owned business-semantic snake-case aliases derived from the twelve ASQ-3 caller fields,
including `questionnaire_interval_months`, `assessment_date`, and canonical domain score/result keys.
Each value MUST be a concrete Chinese description of the corresponding ASQ-3 field. The
`document_type` description MUST require the exact registered type ID or `unknown`, and the
`document_title` description MUST require verbatim title text. Numeric-field descriptions MUST require
only the number, result-field descriptions MUST require the result without a score, and every field
description MUST require `null` when the source value is missing or cannot be confirmed.
Nested model-owned fields, destinations, and commands MUST NOT be admitted. For JPEG/PNG, the existing
single KIE user message MUST contain the admitted image plus one fixed, code-owned instruction to
transcribe all visible page text faithfully in reading order without summarizing or inventing content.
For PDF, the user message MUST contain only the fixed-name PDF data and MUST NOT claim or request a
full-document transcription. The fixed result schema MUST remain in the KIE task configuration in both
branches; the browser cannot supply or modify either instruction or schema.

The adapter MAY normalize only bounded scalar forms, including a numeric string to the requested
number type and the exact string `null` to a missing value. The ASQ-3 bridge MAY additionally normalize
bounded printed Chinese/English result wording, questionnaire-month expressions, and calendar-date
notation into the existing local enum/date forms. When Qwen combines a score and printed result in
either one domain's score scalar or that same domain's result scalar, the bridge MAY recover both fields
only if that single raw scalar contains exactly one bounded numeric token and exactly one unambiguous
allowlisted result phrase. Both recovered fields MUST retain the complete raw scalar as
provider-attested evidence. A scalar with multiple numeric tokens, no result phrase, or conflicting
result phrases MUST NOT produce either recovered field. The bridge MUST NOT calculate the result from
the numeric score or thresholds. A missing or
unusable interval MAY be recovered from the returned document title only when it contains exactly one
month-qualified numeric value. Multiple numeric tokens, result phrases, or month-qualified values MUST
remain missing as ambiguous. Every expected field MUST then be validated independently
against its type, bounds, allowlist, calendar, and literal-consistency rules. Missing and unknown extra
keys MUST NOT fail an otherwise structurally valid `kv_result`; an absent, malformed, overlong,
unsupported, or out-of-range expected field MUST remain missing while other valid fields MAY populate
their suggestions. Invalid response envelopes, invalid JSON, multiple/ambiguous KIE results, or a
structurally unusable `kv_result` MUST still fail the parser as a whole.

The adapter MUST return only the closed document kind `asq3_report | unknown`, supported questionnaire
interval, assessment date, five canonical domain scores, five explicitly printed result zones, and
redacted adapter/model provenance. Arbitrary destinations and unsupported values MUST NOT populate the
form. The parser MUST NOT calculate a zone, infer a value from child-profile data or file metadata,
diagnose, interpret development, or select a database table, route, command, or lifecycle transition.
Provider confidence MUST NOT become save authority.

Because the fixed built-in KIE result does not provide coordinates or separately grounded quotes, an
accepted candidate MAY retain only the bounded raw returned scalar as provider-attested evidence. It
MUST report `page=1` for the single-image branch, `page=null` for the PDF branch, and the bounding box as
unavailable; source locations MUST NOT be fabricated.
The application MUST require code-owned value/evidence consistency after normalization: a numeric
literal for numeric fields, a normalized calendar-date match for the date, or allowlisted printed
wording for a result zone. For the image branch it MAY accept bounded response `text` produced by the
fixed transcription instruction and merge it with bounded `processed_text`, the returned document
title, and accepted KIE scalar evidence into a normalized, deduplicated `recognizedText` corpus. The
PDF branch MAY contribute only bounded `processed_text`, title, and accepted KIE scalar evidence;
`processed_text` MAY be only a fenced rendering of KIE JSON. PDF evidence MUST NOT be represented as
guaranteed full-document OCR or a complete transcription. Neither branch's provider-attested text may
replace per-field validation or become independent pixel-level verification.

The application-owned registry MUST be the only component that derives the logical
`asq3_report_draft` destination from a validated `asq3_report`; `unknown` MUST have no destination.
Routing MUST NOT depend on the provider's type claim. Code MAY recognize an ASQ-3 summary title after
bounded normalization across lines and full-width hyphen variants. If type/title remain unusable, code
MAY apply a strong structural fallback only when at least one grounded questionnaire-month or
assessment-date anchor and grounded, individually reliable score candidates from at least three
distinct canonical domains are present. Multiple fields from one domain MUST count only once. An
ordinary health examination, weak structure, or malformed/ungrounded evidence MUST remain `unknown`.
Even a complete preview MUST NOT create, update, confirm, deactivate, or otherwise persist a report.

#### Scenario: Qwen extracts a valid ASQ-3 summary table

- **WHEN** one valid parser response contains a supported interval/date and schema-valid values for the
  five ASQ-3 domains
- **THEN** code may route the transient preview to `asq3_report_draft` and mark its populated controls as
  unconfirmed cloud-parser suggestions

#### Scenario: Parser proposes an unsupported field or destination

- **WHEN** the provider returns an extra document type, database destination, clinical interpretation,
  inferred zone, or value outside the ordinary ASQ-3 field contract
- **THEN** the unsupported key or field is ignored or remains missing without persistence or execution,
  while unrelated valid ASQ-3 fields may remain as unconfirmed suggestions

#### Scenario: One expected field is malformed

- **WHEN** a structurally valid KIE result contains a valid ASQ-3 date and scores but one expected field
  is absent, malformed, overlong, or outside its allowlist
- **THEN** only that field remains missing, the valid fields may be exposed as unconfirmed suggestions,
  and no report is persisted

#### Scenario: All fields are populated

- **WHEN** the parser produces every required form value
- **THEN** no report exists until a spouse reviews the original, supplies the existing fresh review
  acknowledgement, and separately submits the ordinary ASQ-3 draft command

#### Scenario: Responses includes bounded auxiliary task text

- **WHEN** one valid PDF Responses envelope contains bounded `processed_text` plus KIE scalar results
- **THEN** the text may join the provider-attested evidence corpus, while the application does not call
  it full-document OCR, each candidate still requires valid scalar evidence, and no value is persisted
  automatically

#### Scenario: Image KIE returns transcription text beside structured fields

- **WHEN** one admitted JPEG/PNG is sent in the single fixed KIE request and the response includes
  bounded `text` plus accepted structured fields
- **THEN** the text may join the transient provider-attested evidence corpus for later matching, while
  no second OCR request is made and every prefill remains unconfirmed

#### Scenario: ASQ-3 title is split or uses a full-width hyphen

- **WHEN** bounded normalized text contains the ASQ-3 summary title across adjacent lines or with a
  full-width hyphen while the provider type is missing or invalid
- **THEN** code may classify the preview as `asq3_report` without trusting the provider type claim

#### Scenario: Strong ASQ-3 structure survives without title or type

- **WHEN** one grounded month/date anchor and reliable grounded scores for at least three distinct ASQ-3
  domains survive field validation
- **THEN** code may classify the preview as `asq3_report`, prefill only those validated candidates, and
  still requires separate source review and save

#### Scenario: A weak or unrelated document resembles ASQ values

- **WHEN** an ordinary health examination, title-less document without an anchor, document with fewer
  than three distinct grounded domain scores, or document with malformed evidence is parsed
- **THEN** it remains `unknown`, has no storage destination, and cannot prefill or persist ASQ-3 fields

### Requirement: Cloud parser failure MUST use one geometry-aware local OCR fallback

When an explicitly admitted Qwen parse is unavailable, rejected, timed out, cancelled by the runtime,
or invalid, the same request MAY invoke the local macOS Vision OCR adapter and deterministic mapper.
The service MUST NOT invoke another cloud OCR/parser. After Qwen success or this one local fallback,
the service MAY invoke the selected generation provider exactly once for recognized-text semantic
matching only when the same user action includes fresh semantic disclosure consent and that provider
is available and approved. The semantic request MUST contain only the bounded evidence corpus, never
the source bytes, and MUST NOT be treated as a parser repair or cross-OCR cloud fallback. The public
result MUST distinguish the fixed cloud-parser failure category, actual local fallback provenance, and
optional semantic status.

The Web UI MUST render a local, non-secret explanation only when `failureCode` belongs to its fixed
allowlist and MUST collapse every unknown value to a generic cloud-failure label. It MUST NOT render an
upstream response body, provider message, request ID, or arbitrary server text.

Before deterministic field mapping, the local path MUST reconstruct bounded same-page table rows using
OCR geometry and reading order. It MUST preserve enough original locations/confidence to associate
duplicate numeric values with their domain row. Label comparison MUST apply NFKC normalization plus
bounded punctuation and decorative-suffix removal and MUST map only canonical or high-precision ASQ-3
synonyms; isolated broad labels such as language, movement, cognition, learning, or adaptation MUST NOT
be deterministic aliases. The mapper MUST also reconstruct an unfamiliar label, one unambiguous score,
and an optional printed result that occupy the same geometric row so the row is available as evidence
to the optional semantic stage, without deterministically assigning that unknown label to a field. It
MUST NOT associate values across unrelated pages/rows or calculate missing fields.

If local OCR also fails or remains incomplete, the selected source and current form MUST remain
available for manual completion. No fallback result may be presented as a Qwen success.

#### Scenario: Qwen fails on a report with duplicate scores

- **WHEN** Qwen returns an invalid result and local OCR produces separate positioned blocks for five
  domain names and scores such as `60 / 50 / 50 / 40 / 40`
- **THEN** the local mapper rebuilds each same-row relationship, returns only locally supported
  candidates with local provenance, and makes no second OCR/parser cloud call

#### Scenario: Both parser and local OCR fail

- **WHEN** neither the cloud response nor local recognition yields an accepted field preview
- **THEN** the user keeps the source and form, sees a content-free manual-fallback state, and no report
  or extraction result is stored

#### Scenario: Chat model is selected

- **WHEN** Qwen document parsing fails while any conversation generation provider is selected
- **THEN** the fallback invokes that generation provider at most once only when this recognition
  request also carries the existing fresh semantic-text consent; otherwise it keeps local candidates
  and makes no semantic call

#### Scenario: An unfamiliar table label is reconstructed but not deterministically mapped

- **WHEN** local OCR returns one unknown label, one valid score, and at most one explicit result phrase
  on the same geometric row
- **THEN** the row is preserved as bounded evidence for separately consented semantic matching, while
  deterministic output leaves the corresponding canonical field missing

#### Scenario: A broad word is present without a high-precision ASQ-3 label

- **WHEN** a row contains only a broad term such as language, movement, cognition, learning, or
  adaptation beside a plausible number
- **THEN** deterministic mapping does not assign that number to an ASQ-3 field

### Requirement: Parser and fallback results MUST preserve review, privacy, and stale-result boundaries

Cloud-parser and local-OCR results MUST form a validated baseline that remains available when semantic
analysis is not consented, unavailable, or fails. A grounded semantic candidate MAY fill a baseline
gap; an equal baseline and semantic value MUST be marked as agreement; a disagreement MUST remain an
unresolved conflict and MUST NOT silently replace the direct value. If Qwen initially returns
`unknown`, its individually valid direct fields MUST remain latent and MAY be exposed only when grounded
semantic evidence establishes `asq3_report`. Results MUST fill only empty form fields, identify their
actual origin, and remain correctable or clearable. Every analysis, source change, or field edit MUST
reset the full-source review acknowledgement. A result for an earlier source, report version, member
identity, session, or browser request generation MUST be discarded before it changes the visible form.

Source bytes, base64 bodies, parser prompts, raw provider responses, OCR text/blocks, reconstructed
rows, extracted values, and transient evidence MUST NOT enter PostgreSQL, browser persistence, cache
APIs, logs, metrics, traces, or public errors. The implementation MAY retain only content-free outcome
categories and latency/count aggregates. Timeout/cancellation MUST release transient buffers.

Automated tests MUST use synthetic sources and injected provider transport. An attended live
interoperability canary MAY use only non-PII synthetic or official public material and MUST NOT read or
upload a selected/retained family report. This capability MUST remain limited to the supervised
loopback Alpha and MUST NOT imply production approval, data residency, health-report support, a general
ingestion system, or real family-report end-to-end extraction quality.

The implementation MUST NOT claim that Alibaba Cloud documents or guarantees the exact PDF
`input_file.file_data` plus KIE composition. It MAY record the 2026-09-11 non-PII synthetic PDF HTTP-200
result only as time-bounded Alpha interoperability evidence that may become invalid when the upstream
implementation changes. The recorded complete-bridge result MAY state `asq3_report`, all twelve
candidates (20 months, 2026-09-10, `60/50/50/40/40`, and five explicit
`Above Cutoff -> on_schedule` results), and `page=null` for every PDF evidence item.

#### Scenario: User edits a prefilled field

- **WHEN** a spouse corrects a cloud-parser or local-fallback suggestion
- **THEN** the manual value wins, source review becomes unacknowledged, and the parser cannot overwrite
  that field with a late response

#### Scenario: Direct and semantic candidates are fused

- **WHEN** optional semantic analysis agrees with a validated direct value, omits it, fills a missing
  direct field, or proposes a different plausible value
- **THEN** the service respectively marks agreement, preserves the direct value, admits the grounded
  semantic gap-fill, or returns an unresolved conflict, and never persists any outcome automatically

#### Scenario: An earlier request completes late

- **WHEN** the source, report, member, session, or request generation changes before parsing completes
- **THEN** the old result is discarded and cannot alter the form, review state, or persistence

#### Scenario: Automated verification exercises the adapter

- **WHEN** repository tests cover Qwen request and response behavior
- **THEN** they use only synthetic fixtures and injected transport, retain no parser body, and make no
  real family-document cloud call

#### Scenario: Attended interoperability canary is executed

- **WHEN** an operator verifies the public Qwen endpoint outside the automated suite
- **THEN** the canary uses only synthetic or official public non-PII material, does not read the user's
  selected or retained report, and its success is reported only as endpoint/request-shape evidence

#### Scenario: Synthetic PDF interoperability is reported

- **WHEN** documentation describes the attended 2026-09-11 PDF canary
- **THEN** it states that `file_data` plus PDF KIE is not shown as a complete official example, may stop
  working upstream, and does not prove production support or real family-report quality; it may report
  the twelve complete-bridge candidates and null PDF evidence pages observed in that canary

#### Scenario: Qwen puts one score and one result phrase in either domain field

- **WHEN** one domain's score or result scalar contains exactly one valid numeric token and exactly one
  allowlisted result phrase while its paired field is empty or unusable
- **THEN** the raw scalar may produce both independently validated candidates with that complete raw as
  provider-attested evidence, without treating the numeric score as a result-zone calculation

#### Scenario: Qwen returns ambiguous recovery material

- **WHEN** a candidate recovery scalar has multiple numeric tokens, no result phrase, or conflicting
  result phrases, or the returned title has multiple month-qualified values
- **THEN** the ambiguous score, result, or interval remains missing while unrelated valid candidates
  remain available

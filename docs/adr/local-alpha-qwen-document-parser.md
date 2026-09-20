# ADR: Local Alpha uses an independently selected Qwen document parser

- Status: accepted for implementation in the supervised local Alpha
- Date: 2026-09-10
- Scope: ASQ-3 smart prefill only

## Context

The existing local OCR correctly recognized the five scores in a real ASQ-3 summary report, but Vision
returned labels and scores as separate positioned blocks. The deterministic mapper expected both in
one text item, so the fields remained empty. The text-semantic stage could not safely disambiguate two
`50` and two `40` values after geometry had been discarded.

Qwen3.5-OCR is a document-oriented visual model with key-information extraction, table/document
parsing, and text-localization capabilities. It can inspect the source layout directly, which is a
better fit for this failure than adding more label aliases. Sending the source to it creates a larger
privacy boundary than the current local-OCR-plus-text-model path.

## Decision

Add a provider-neutral document-parser capability with one fixed initial cloud implementation:
provider ID `qwen-document-ocr`, backed by Alibaba Cloud Model Studio `qwen3.5-ocr` and its native
`key_information_extraction` task. It reuses the existing owner-only Qwen credential, workspace,
retention choice, and `approvedForFamilyData` review; this slice does not invent a second
parser-specific approval. Its selection is independent of the conversation provider: selecting Qwen
for chat never selects document parsing, and parser selection never changes conversation bindings.

One explicit smart-recognition action may send one admitted source to the selected parser only after a
fresh acknowledgement that the original bytes leave the Mac. The endpoint, model, extraction task,
schema, and bounds are owned by code. The parser returns only untrusted ASQ-3 candidates; application
code validates fields, owns the `asq3_report -> asq3_report_draft` routing decision, and never saves the
preview automatically.

If the Qwen attempt cannot produce an accepted preview, that same request runs only the local macOS
Vision path. The local mapper first reconstructs same-page table rows from OCR geometry so duplicate
scores stay attached to the correct domain. The UI states that the cloud parser failed and the shown
result came from local fallback. It does not contact another OCR/parser provider. After either a
successful Qwen parse or this local fallback, the same explicit action may run one separate
recognized-text semantic pass only when the user has acknowledged that disclosure and the currently
selected, family-data-approved generation provider is available. That optional pass receives bounded
text evidence, never starts a second OCR operation, never receives source bytes, and never retries
through another generation provider.

Every candidate remains subject to manual comparison with the original, fresh review acknowledgement,
ordinary draft save, and later wife-only confirmation. Parser inputs and outputs remain transient.

The image composition applies a conservative product limit of 7 MiB to one JPEG/PNG image so the
encoded image, schema, and request envelope remain under the adapter's 10 MiB budget. The native PDF
extension accepts one report PDF within the existing 8 MiB source limit. It sends the original PDF
bytes directly to the fixed public or workspace `/compatible-mode/v1/responses` endpoint as
`input_file.file_data=data:application/pdf;base64,...`, using the fixed provider-visible filename
`asq3-report.pdf`, model `qwen3.5-ocr`, `store=false`, and the same semantic KIE schema. The user's
filename is not sent. No rendered page, OSS object, public URL, provider file resource, or local
temporary file is created.

Alibaba Cloud documents native PDF input through Responses using `input_file.file_url`, documents
KIE/result-schema separately, and limits non-`document_parsing` PDF tasks to at most ten pages, but its
current reference does not list `input_file.file_data` or show this exact PDF plus KIE envelope.
The Alpha cannot currently preflight page count reliably; an upstream rejection uses the sanitized
local Vision fallback with the original PDF. A 2026-09-11 attended non-PII synthetic PDF canary returned
HTTP 200; the complete application bridge classified `asq3_report` and produced all twelve candidates:
20 months, 2026-09-10, `60/50/50/40/40`, and five explicit `Above Cutoff -> on_schedule` results. All PDF
evidence pages were `null`. That is time-bounded Alpha interoperability evidence, not a provider
guarantee or production approval, and it may stop working after an upstream change.

The built-in KIE result does not supply a bounding box for each extracted value. The request therefore
uses a completely flat, code-owned result schema with `document_type`, `document_title`, and stable
business-semantic snake-case keys such as `assessment_date`, `communication_score`, and
`personal_social_result`. For JPEG/PNG, the single KIE request also contains one code-owned instruction
to transcribe every visible title, label, table row, and number in reading order without inference.
Bounded response `text`, bounded `processed_text`, and accepted KIE scalar evidence are merged into the
transient evidence corpus. This is still one Qwen OCR request, not a second transcription call.
These readable keys replaced an initial 26-key opaque
`fNNN_value`/`fNNN_evidence` design after an attended non-PII canary showed that Qwen returned an empty
`kv_result` for that schema while the same synthetic ASQ-3 image returned its date and five scores with
semantic keys. The result schema remains in the fixed KIE task configuration. Its descriptions use the
actual Chinese ASQ-3 field meaning, require `document_type` to be the exact registered ID or `unknown`,
and request `document_title` verbatim. This reduces paraphrase without making the provider's type claim
authoritative. Numeric fields are instructed to return only the number, result fields to omit the
score, and missing values to return `null`. The PDF request does not add the image transcription
instruction: it continues to rely only on bounded Responses `processed_text`, the title, and accepted
KIE scalar evidence. A live PDF response showed `processed_text` may only be a fenced rendering of KIE
JSON, not full-document OCR. Neither image response text nor PDF auxiliary text is independent pixel
proof, and neither can replace each field's own valid evidence.

Missing and extra result keys are handled conservatively, and each expected field is normalized and
validated independently. A malformed or unsupported field becomes a missing suggestion instead of
invalidating otherwise usable fields. Narrow local normalization covers provider scalar strings,
printed Chinese/English result wording, calendar dates, and questionnaire-month expressions before the
ordinary ASQ-3 allowlists and bounds run. PDF canaries returned combined values in both directions:
`60 Above Cutoff` in a score field, or an empty score with that raw in the same-domain result field. The
bridge may recover both score and result from either scalar only when the same raw contains exactly one
bounded numeric token and exactly one unambiguous explicit result phrase. Both retain the complete raw
as provider-attested evidence. Multiple numbers, no phrase, conflicting phrases, or multiple month
values are rejected as ambiguous; a result is never calculated from its score or thresholds. An
interval is recovered only from one unique month-qualified number in the title. Because KIE supplies no independent coordinates
or quotes, the accepted raw value itself is retained only as bounded provider-attested evidence. A
single image reports `page=1`; PDF reports `page=null`; both report coordinate space unavailable and
`bbox=null`. The provider-neutral `recognizedText` is only a locally deduplicated corpus of bounded
image response `text` when present, auxiliary `processed_text`, accepted values, and the returned
document title. The PDF branch still has only bounded `processed_text`/KIE evidence and is not
guaranteed full-document OCR or independent proof against source pixels. The user still performs the
visual verification.

Application routing does not depend on provider type shape. A bounded normalized title can establish
ASQ-3 when it is split across lines or uses a full-width hyphen. If type and title are unusable, the
only structural fallback requires at least one grounded month/date anchor plus reliable grounded scores
from at least three distinct canonical domains. Multiple fields from one domain count once. Ordinary
health examinations, weaker structures, and malformed or ungrounded evidence remain `unknown`; even a
recognized preview only prepopulates the form and never saves it.

When consented semantic analysis is available, the application treats validated Qwen fields as a
document-parser baseline and analyzes only its bounded evidence text. A missing direct field may be
filled by a grounded near-synonym match; equal direct and semantic values become agreement; a mismatch
becomes an unresolved conflict and is not prefilled. Independently valid direct candidates survive a
semantic failure. If Qwen could not initially establish the document kind, its valid fields remain
latent and can be exposed only when grounded semantic evidence establishes `asq3_report`.

The deterministic fallback complements that pass with a bounded high-precision alias registry. It
normalizes NFKC, punctuation, and decorative domain suffixes, while keeping short ambiguous terms such
as `语言`, `运动`, `认知`, `学习`, and `适应` out of automatic mapping. Geometry reconstruction no longer
requires a known alias first: an unfamiliar text label beside one unambiguous score and an optional
printed result can become one reconstructed evidence row for semantic analysis, without itself becoming
a deterministic field match. Rows containing multiple score-like cells remain unreconstructed.

Automated verification continues to use synthetic reports and injected transport. An attended live
canary on 2026-09-10 additionally used only non-PII synthetic material and an official public benchmark:
the public endpoint and configured API key accepted both the official minimal image-only and
image-plus-text shapes, and the semantic-key KIE request extracted the synthetic report's date and five
scores. It did not send the user's screenshot or another real family document to Qwen. This evidence
establishes public-endpoint/request-shape interoperability only; it does not approve production use or
claim real family-report end-to-end extraction quality.

## Consequences

- Common table layouts can be tested without making chat-model selection serve as document-parser
  selection.
- A cloud parse sends more sensitive data than local OCR: the original image or PDF source, not merely bounded
  recognized text, crosses the provider boundary on each consented request.
- Same-request local fallback improves recovery without adding another external recipient, but its
  provenance must remain visible and it cannot be reported as cloud success.
- The optional second stage may disclose bounded recognized text to the selected generation provider;
  it requires per-request acknowledgement and does not disclose the source or invoke another OCR.
- The parser allows up to 90 seconds for the fixed KIE operation, and the Web UI exposes only an
  allowlisted, non-secret failure category when Qwen falls back locally.
- PDF Responses requests fix `store=false`; this request flag does not by itself establish provider-side
  zero retention, which remains governed by the reviewed account and contractual terms.
- The first slice remains ASQ-3-only. Health examinations and all other documents resolve to unknown
  and have no storage contract.
- This decision does not approve Alibaba Cloud for production, prove region/retention guarantees, or
  replace the existing local OCR/manual-entry path.

## Rejected alternatives

- Keep adding aliases without geometry: cannot reliably bind repeated scores to table rows.
- Reuse whichever chat model is selected as the document parser: collapses parser capability,
  approval, and source-byte disclosure decisions. The selected generation provider may only perform
  the separately disclosed, bounded recognized-text semantic stage.
- Automatically try several cloud parsers: discloses one family source to more recipients.
- Save schema-valid parser output immediately: structured model output can still be wrong and is not a
  substitute for family review.

## References

- [Alibaba Cloud Model Studio: Qwen-OCR API reference](https://help.aliyun.com/en/model-studio/qwen-vl-ocr-api-reference)
- [Alibaba Cloud Model Studio: Text extraction with Qwen-OCR](https://help.aliyun.com/en/model-studio/qwen-vl-ocr)
- [Alibaba Cloud Model Studio: OpenAI-compatible Responses API](https://help.aliyun.com/en/model-studio/qwen-api-via-openai-responses)

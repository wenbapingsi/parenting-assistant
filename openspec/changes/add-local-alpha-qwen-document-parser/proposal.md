## Why

The local Alpha can already recognize ASQ-3 text and ask a text model to match noncanonical labels,
but a real ASQ-3 summary table may be split into independent OCR blocks. The digits can be recognized
correctly while their row relationship to `沟通`, `粗大动作`, and the other domains is lost, leaving
the form empty. Improving aliases alone cannot recover visual table structure reliably.

The next product-learning slice should add one purpose-built document parser that sees the admitted
source layout and returns bounded ASQ-3 structure. It must remain independently selected from chat,
make source-byte disclosure explicit, and preserve the existing local/manual path when cloud parsing
cannot be used.

## What Changes

- Add a provider-neutral document-parser operation and one fixed local-Alpha candidate,
  `qwen-document-ocr` backed by Alibaba Cloud Model Studio `qwen3.5-ocr`, for direct document
  classification and key-field extraction from an explicitly submitted ASQ-3 image or PDF source.
- Reuse the existing configured, `approvedForFamilyData` Qwen credential and reviewed retention choice,
  but select the document parser independently of the conversation generation provider and legacy
  OCR-provider mode. Selecting Qwen for chat does not select Qwen3.5-OCR.
- Require a fresh per-request acknowledgement before any source bytes leave the machine. Preview,
  ordinary save, provider selection, and the existing synthetic chat connection test do not disclose
  a family source or claim to test document parsing.
- Normalize the parser response into the existing ASQ-3 candidate contract, then let code validate the
  closed `asq3_report | unknown` kind, allowed fields, value ranges, and the only current logical
  destination `asq3_report_draft`.
- Use stable, readable business-semantic snake-case KIE keys and validate each returned field
  independently. Missing, extra, or malformed individual keys remain missing suggestions instead of
  discarding otherwise valid date/score candidates; locally normalize bounded Chinese result wording,
  date, and month expressions before the existing allowlists and ranges. For known Qwen PDF drift,
  recover a domain's score and result in either direction only when the same raw score/result scalar
  contains exactly one bounded numeric token and exactly one unambiguous allowlisted result phrase;
  retain that complete raw scalar as provider-attested evidence. Multiple numbers, a missing phrase,
  or conflicting phrases remain missing; no result is calculated from thresholds. Backfill the
  questionnaire interval only from one unambiguous month-qualified number in the returned title.
- Describe every KIE key in concrete Chinese ASQ-3 terms, require the provider to return the exact
  code-owned document type ID or `unknown`, ask it to reproduce the title verbatim, require numeric
  fields to return only numbers, result fields to omit scores, and missing values to return `null`.
  For JPEG/PNG, add one code-owned instruction to the same KIE request asking for a literal full-image
  transcription in reading order, and merge bounded response `text`, bounded `processed_text`, and KIE
  scalar evidence into the transient corpus. For PDF Responses, continue to admit only bounded
  `processed_text` plus title/KIE evidence. PDF `processed_text` may be a fenced rendering of KIE JSON,
  not full-document OCR, and MUST NOT be represented as a complete transcription.
- Recognize ASQ-3 from a normalized title even when OCR splits it across lines or uses a full-width
  hyphen. When title/type are unavailable, allow one code-owned strong-structure fallback only if at
  least one grounded anchor (questionnaire month or assessment date) and grounded scores for at least
  three distinct ASQ-3 domains survive field validation. Ordinary examination reports, weak structure,
  and malformed or ungrounded evidence remain `unknown`.
- If the Qwen parser is unavailable, rejected, times out, or returns invalid output after an explicit
  request, run the local OCR path in that same request and label the result as a local fallback. Never
  retry the family source through another cloud OCR/parser provider.
- Improve local OCR fallback by rebuilding same-row table evidence from bounded geometry before
  deterministic ASQ-3 mapping. Apply a bounded high-precision synonym registry after NFKC,
  punctuation, and decorative-suffix normalization, while leaving broad labels to semantic analysis.
  Reconstruct unfamiliar label/score/result rows without treating the unfamiliar label as a
  deterministic match; reject ambiguous multi-score rows.
- After a successful Qwen parse or a local fallback, optionally submit only the resulting bounded text
  evidence to one snapshot of the selected generation provider when it is configured, approved, and
  the user has given fresh recognized-text consent. Fuse direct/parser and semantic candidates per
  field: preserve a direct value when semantic output is missing or fails, admit a grounded semantic
  value when the baseline is missing, mark equal values as agreement, and leave disagreement
  unresolved. This second stage is not another OCR operation or a cross-OCR-cloud fallback.
- Keep all parser/OCR output transient. A spouse must still compare every candidate with the original
  report, acknowledge review, and separately save the ordinary ASQ-3 draft.
- Keep the image KIE path at its conservative 7 MiB limit and add a native PDF path for one admitted
  PDF of at most the report feature's 8 MiB limit. The service sends the PDF bytes directly as a
  fixed-name `data:application/pdf;base64,...` `input_file.file_data` item to the fixed Qwen3.5-OCR
  Responses endpoint with `store=false`; it never sends the user's original file name and does not
  create an OSS object, temporary public URL, or durable provider file.
- Keep the same semantic KIE schema and field-by-field validation for PDF. This is an Alpha
  interoperability composition: Alibaba Cloud documents Responses PDF input and KIE separately, but
  does not document this exact `file_data` plus PDF KIE envelope. A 2026-09-11 non-PII synthetic live
  canary returned HTTP 200; the complete application bridge classified `asq3_report` and produced all
  twelve candidates: month 20, date 2026-09-10, scores `60/50/50/40/40`, and five explicit
  `Above Cutoff -> on_schedule` results. PDF evidence pages remained `null`. That evidence may change
  upstream and is not a production compatibility guarantee.

## Capabilities

### New Capabilities

- `local-alpha-qwen-document-parser`: Independently selected, disclosure-aware Qwen3.5-OCR parsing of
  admitted ASQ-3 sources with strict local validation and a same-request local OCR fallback.

### Modified Capabilities

- `local-alpha-provider-admin`: Redacted document-parser selection is separate from conversation-model
  selection while reusing the existing Qwen credential, retention review, and family-data approval.
- `local-alpha-asq3-guided-workflow`: Smart recognition can use a cloud document parser and local OCR
  table-row reconstruction without weakening reviewed persistence.
- `local-alpha-semantic-document-prefill`: Direct image/document parsing becomes an alternative first
  analysis path whose bounded evidence, or the bounded local fallback evidence, may feed the existing
  separately consented recognized-text semantic matcher.
- `local-real-text-alpha`: The Web UI explains which engine receives source bytes, which fallback was
  used, and that every populated field remains unconfirmed.

## Non-goals

- General child-document ingestion, health-exam extraction/storage, document inboxes, batch upload,
  background parsing, knowledge-base ingestion, or a new report schema
- Automatic scoring, result-zone calculation, diagnosis, developmental interpretation, or clinical
  advice
- Automatic create/update/confirm/deactivate operations, model-owned routing, or persistence of parser
  output
- Automatic fallback to another cloud OCR, multimodal parser, or generation provider; a second OCR
  pass after Qwen succeeds. One explicitly consented bounded-text semantic stage remains in scope.
- Arbitrary endpoint/model configuration, browser-held API keys, production approval, or a real family
  document cloud smoke test in automated verification

## Dependencies

- The current ASQ-3 source admission, source preview, strict report schema, manual review
  acknowledgement, draft lifecycle, wife-only confirmation, and closed code-owned routing registry
- The owner-only local provider vault, redacted administration APIs, fixed Qwen workspace coordinate,
  active-member authorization, same-origin CSRF controls, and loopback HTTPS session
- The macOS Vision OCR adapter, bounded OCR geometry, deterministic mapper, manual-entry path, and
  transient semantic-document preview contracts

## Rollout Assumptions

- The cloud document parser is disabled until an administrator has configured and approved the
  existing fixed Qwen entry, reviewed the exact account/model/retention terms, and separately selected
  it for document parsing.
- Every family-source parse starts unacknowledged even though the parser reuses the Qwen entry's
  `approvedForFamilyData` state.
- Images outside the parser's 7 MiB limit, PDFs outside the report feature's 8 MiB limit, and other
  unsupported media go directly to local OCR/manual entry and are not partially uploaded. The
  current service cannot reliably preflight PDF page count; Qwen's documented non-document-parsing
  limit is at most ten pages, so an upstream page-limit rejection is sanitized and falls back to the
  original PDF through local Vision.
- A Qwen failure may fall back locally because that fallback creates no additional off-device
  disclosure. The response must preserve both the failed cloud attempt category and the actual local
  result provenance. If the user also consents to semantic text analysis, the bounded local result may
  then go to the selected generation provider without sending source bytes or choosing another OCR.
- Synthetic and injected-transport tests validate the request/response contract. One attended non-PII
  public-endpoint canary has additionally confirmed the configured API key/request envelope and the
  semantic-key KIE shape with synthetic/official public material. It did not use the user's report and
  does not establish production approval or real family-report end-to-end quality.
- Only ASQ-3 is registered. Unsupported or ambiguous material resolves to `unknown` and has no storage
  destination.
- This remains an attended one-machine Alpha with `productionReady=false`.

## Breaking-change Impact

- The PDF extension is additive to provider administration and the ASQ-3 preview response. Existing chat
  selection, local OCR, cloud image OCR, recognized-text semantic matching, manual entry, and report
  lifecycle contracts remain available.
- No PostgreSQL family-data migration, parser-result table, new report type, or purge-ledger change is
  required. Any new vault document shape must remain backward-readable and secret-free in public
  projections.

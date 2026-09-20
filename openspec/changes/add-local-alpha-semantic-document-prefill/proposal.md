## Why

The local Alpha can recognize ASQ-3 source text through local/cloud OCR or the independently selected
Qwen document parser, but direct mapping cannot safely cover every publisher heading. A valid report
can therefore produce useful same-row evidence and still leave the form empty when the publisher uses
different names for the same assessment domains.

The next product-learning slice should add semantic understanding between OCR and form prefill. It
must improve fuzzy label matching without turning a model into a database writer or pretending that
the Alpha already supports a general child-document ingestion system.

## What Changes

- Add a provider-neutral semantic-analysis step after either direct Qwen parsing or local/cloud OCR.
  One explicit **smart recognize and prefill** action may obtain one bounded evidence corpus and then
  use one snapshot of the selected, configured, family-data-approved generation model.
- Classify a document with the exact current vocabulary `asq3_report | unknown`. A code-owned registry,
  not the model, derives `asq3_report_draft` as the only current destination.
- Let the model map noncanonical ASQ-3 headings to the existing interval, assessment-date, score, and
  printed-zone fields, but require every returned value to cite bounded current-request evidence and
  pass ordinary server validation. Meaningless number-only citations and reuse of one evidence set for
  multiple distinct domains are rejected.
- Merge semantic suggestions with the existing direct baseline conservatively. Direct candidates may
  come from deterministic OCR or validated Qwen KIE; missing direct values may accept one grounded
  semantic proposal, agreement remains visible, conflicts stay unresolved, and semantic failure keeps
  the direct baseline.
- Return only transient classification and prefill suggestions. The selected model cannot create,
  update, confirm, deactivate, or otherwise persist a report.
- Keep direct OCR/Qwen suggestions and manual entry available when semantic analysis is disabled,
  unavailable, rejected, stale, or invalid.
- Distinguish local/cloud OCR from local/cloud semantic execution in the Web UI. Local OCR followed by
  a cloud model must disclose that recognized text, but not the source file, will leave the machine.
- Keep a small high-precision deterministic alias set using NFKC, punctuation, and decorative-suffix
  normalization. Preserve unfamiliar label/score/result blocks reconstructed on the same geometric row
  as semantic evidence, but never map broad labels such as language, movement, cognition, learning, or
  adaptation by deterministic rule alone.

## Capabilities

### New Capabilities

- `local-alpha-semantic-document-prefill`: Evidence-grounded document classification and ASQ-3 form
  matching after OCR, with code-owned routing and reviewed persistence boundaries.

### Modified Capabilities

- `local-alpha-asq3-guided-workflow`: The deterministic OCR preview may be augmented by transient,
  evidence-grounded semantic suggestions without weakening manual review or fallback behavior.
- `local-alpha-provider-admin`: One explicitly requested semantic-analysis call may use a snapshot of
  the selected provider, independently of conversation generation.
- `local-real-text-alpha`: The upload experience can suggest the ASQ-3 form or report an unknown type
  before the user chooses whether to save a reviewed draft.

## Non-goals

- Supporting, extracting, or persisting child health-exam reports, medical records, or any document
  type other than ASQ-3
- A generic document inbox, batch ingestion, background jobs, reprocessing history, or knowledge-base
  ingestion
- Sending source files or rendered pages to the generation provider used by this semantic stage, or
  using that provider call as another OCR/parser attempt. Independently selected Qwen document parsing
  remains governed by its own source-byte consent and parser specification.
- Model-computed ASQ-3 scores, cutoff lookup, zone inference, questionnaire-item extraction, diagnosis,
  or clinical interpretation
- Automatic persistence, automatic confirmation, or accepting a model-proposed database table, API
  route, command, or storage destination
- Cross-provider fallback, semantic repair calls, arbitrary model selection, or production enablement

## Dependencies

- The existing provider-neutral OCR evidence, Qwen document-parser evidence, deterministic ASQ-3
  mapper, candidate states, source preview, manual-review acknowledgement, and strict ASQ-3 draft
  lifecycle
- The fixed local generation-provider catalog, private credential vault, selected-provider router, and
  family-data approval state
- Existing loopback HTTPS session, active-member authority, CSRF, source admission, request cancellation,
  and no-store browser controls

## Rollout Assumptions

- Semantic analysis is an optional augmentation. The validated direct baseline from deterministic OCR
  or Qwen KIE remains available in every environment.
- The current selectable generation providers are cloud services. A combined action therefore requires
  an explicit recognized-text disclosure acknowledgement even when OCR itself runs locally or the
  source was already disclosed separately to Qwen3.5-OCR.
- A Qwen image KIE response may contribute bounded full-transcription `text`; a Qwen PDF contributes
  only bounded `processed_text`, title, and accepted KIE scalar evidence. PDF evidence is not promised
  to be a complete transcription. Neither Qwen success nor local fallback starts a second OCR or
  cross-OCR-cloud fallback before semantic matching.
- `asq3_report` is the only registered type with a destination. Any other, ambiguous, unsupported, or
  invalid classification resolves to `unknown` and creates no record.
- The registry may gain a code-owned handler for a future type such as `child_health_exam`, but that
  identifier is not part of this change's accepted model output, public result, UI promise, or storage
  behavior.
- This remains an attended one-machine Alpha with `productionReady=false`.

## Breaking-change Impact

- The change is additive: it introduces a document-analysis preview contract and additive semantic
  readiness in status projections. Existing manual entry and deterministic OCR preview remain valid.
- Generation-provider adapters gain a strict semantic-analysis operation or equivalent bounded port;
  conversation request/response schemas and stored turns do not change.
- No PostgreSQL migration, durable semantic-result table, new report type, or purge-ledger revision is
  required because analysis results are transient and only the existing reviewed ASQ-3 draft command
  may persist data.

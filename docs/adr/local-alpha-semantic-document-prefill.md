# ADR: Local Alpha semantic document prefill

- Status: accepted for supervised local Alpha
- Date: 2026-09-09

## Context

The deterministic ASQ-3 OCR mapper can extract values when a source uses known headings, but report
publishers may use semantically equivalent labels such as `交流能力` or `大肌肉动作`. Expanding a static
alias list alone would remain brittle. The local Alpha already has a selected, configured generation
provider that can propose a bounded semantic match, but that provider is cloud-hosted and must not
gain persistence authority.

## Decision

One explicit **recognize, understand, and prefill** action may run the configured OCR provider or the
independently selected Qwen document parser, and then submit a bounded set of recognized evidence
lines to a snapshot of the currently selected, family-data-approved generation provider. This second
stage runs only after per-request consent and provider readiness. OCR/document parsing and semantic
execution remain separate boundaries:

- local macOS Vision OCR keeps the source bytes and rendered PDF pages on the machine;
- cloud OCR may receive admitted image bytes only under its separate approval and per-request consent;
- Qwen document parsing may receive one separately consented image or PDF and yields only a bounded
  transient evidence corpus for the optional semantic stage;
- the selected semantic model receives bounded recognized text, never source bytes, rendered pages,
  the file name, stable family/report identifiers, conversation history, or tools;
- because every currently selectable semantic model is cloud-hosted, recognized text leaves the
  machine only after a separate per-request acknowledgement; and
- a request snapshots exactly one model adapter and never retries or falls back through another
  provider.

The model's accepted document-kind vocabulary is closed to `asq3_report | unknown`. The model does not
choose a database table, route, command, or storage destination. After strict schema and OCR-evidence
validation, a code-owned registry derives only:

```text
asq3_report -> asq3_report_draft
unknown     -> no destination
```

For `asq3_report`, the model may propose mappings only for the existing questionnaire interval,
assessment date, five domain scores, and five source-printed result zones. Every value must cite a
bounded OCR-like evidence location, include meaningful label context rather than an isolated number,
and pass the ordinary ASQ-3 validation. The same evidence set cannot be reused to assign different
canonical domains. It cannot calculate a zone, infer missing facts, score a questionnaire, diagnose a
child, or issue a persistence command.

Deterministic OCR and validated Qwen candidates remain available as separate baselines. Manual values
are not overwritten; equal baseline/model values become agreement, a semantic value may fill a missing
baseline field, and disagreement remains uncertain. Missing consent, configuration, provider failure,
or invalid output preserves the available baseline, selected source, and manual-entry path without a
repair call or provider retry. A Qwen field that was validated while its initial document type remained
unknown stays latent unless grounded semantic evidence subsequently establishes `asq3_report`.

The local deterministic mapper uses a bounded set of high-precision ASQ synonyms after NFKC,
punctuation, and decorative-suffix normalization. It deliberately excludes broad labels such as
`语言`, `运动`, `认知`, `学习`, and `适应`. Its geometry layer may reconstruct an unfamiliar label, one
unambiguous score, and an optional printed result into a same-row evidence item without automatically
mapping that unknown label. This gives the semantic stage row context while keeping ambiguous or
multi-score rows out of deterministic prefill.

Semantic classification, evidence, and candidates are transient. Neither the model nor the analyzer
writes PostgreSQL. A spouse must inspect the source, correct the form, acknowledge full-source review,
and explicitly save the ordinary ASQ-3 draft; wife confirmation remains a later separate operation.
Raw OCR lines, prompts, and raw model responses are not stored in PostgreSQL or browser storage and
must not enter logs or public errors.

## Current scope

Only ASQ-3 has a registered form and persistence contract. Health-exam reports, medical records, and
all other documents resolve to `unknown`; the Alpha does not extract or store them. Adding another
document type requires a separate reviewed product schema, registry entry, form, authorization rule,
persistence command, retention decision, and tests.

This decision is limited to the attended, one-machine local Alpha and does not change
`productionReady=false` or grant production provider approval.

## Consequences

Fuzzy ASQ-3 headings can be matched without granting probabilistic output direct write access. The
trade-off is a second disclosure boundary: choosing local OCR guarantees only that the original file
stays local, not that the recognized text stays local when semantic analysis is requested. If a user
does not accept that disclosure, deterministic OCR and manual entry remain the supported path.

No database migration or durable semantic-analysis table is introduced. A future local semantic
model can implement the same bounded port, but the current Alpha does not provide one.

The later [Qwen document-parser ADR](local-alpha-qwen-document-parser.md) adds an independently
selected image/PDF path. Its successful output and its local fallback may now feed this optional
second-stage semantic matcher, but they do not alter the rule that source bytes are never included in
the generation-provider request. The UI, approval, consent, operation, provenance, and OCR fallback
boundaries remain separate; no semantic request performs a second OCR or selects another OCR cloud.

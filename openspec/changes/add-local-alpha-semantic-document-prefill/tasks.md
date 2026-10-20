## 1. Contracts and registry — `local-alpha-semantic-document-prefill`

- [x] 1.1 Define strict versioned semantic input/output contracts with only `asq3_report | unknown`,
      existing ASQ-3 fields, bounded OCR-line references, and no model-owned destination
- [x] 1.2 Add the code-owned registry mapping `asq3_report` to the logical `asq3_report_draft`
      destination and mapping `unknown` to no destination
- [x] 1.3 Add evidence validation and versioned merge rules that preserve manual values, deterministic
      candidates, conflicts, source locations, and distinct OCR/semantic provenance
- [x] 1.4 Add synthetic contract fixtures for noncanonical Chinese ASQ headings, unsupported documents,
      invalid kinds/destinations, ungrounded values, explicit zones, and rule/model conflicts

## 2. Provider and orchestration — `local-alpha-semantic-document-prefill`

- [x] 2.1 Add a bounded semantic-analysis provider operation using one selected configured and
      family-data-approved provider snapshot, strict structured output, cancellation, and no fallback
- [x] 2.2 Build the synchronous evidence-to-semantic pipeline so the validated direct baseline from
      deterministic OCR or Qwen KIE remains available when semantic analysis is skipped or fails
- [x] 2.3 Bound recognized lines/characters and exclude files, names, stable coordinates, conversation
      history, tools, arbitrary destinations, and persistence capabilities from the model request
- [x] 2.4 Cover provider switching during a request, missing provider/approval/consent, timeout,
      cancellation, wrapper/schema failure, prompt-like source text, and zero secondary provider calls

## 3. API and Web UI — `local-alpha-semantic-document-prefill`, `local-real-text-alpha`

- [x] 3.1 Add the authenticated no-store document-analysis preview and additive semantic status
      projection with separate OCR-byte and recognized-text cloud disclosure gates
- [x] 3.2 Return only validated classification, code-derived destination, merged candidates, bounded
      locations, redacted provider state, origins, and policy versions; never return raw OCR/model text
- [x] 3.3 Add one explicit smart-recognition action that truthfully distinguishes local/cloud OCR from
      local/cloud semantic execution and automatically opens only the registered ASQ-3 form
- [x] 3.4 Prefill only empty fields, visibly distinguish rule/model/combined candidates, retain manual
      correction, reset source review after analysis or edits, and discard stale responses
- [x] 3.5 Keep deterministic-only and manual-entry paths usable for unknown documents and every OCR or
      semantic failure without creating, updating, confirming, or deactivating a report

## 4. Verification and rollout — `local-alpha-semantic-document-prefill`

- [x] 4.1 Add focused tests for fuzzy ASQ classification/mapping, evidence grounding, closed routing,
      merge conflicts, strict schemas, no-write behavior, content-free errors, and transient cleanup
- [x] 4.2 Add Web asset tests for disclosure copy, empty-field-only prefill, unknown handling, manual
      fallback, identity/source/version invalidation, and review-acknowledgement reset
- [x] 4.3 Confirm with migration and purge tests that no schema, durable semantic row, provider payload,
      or new report type was added and existing active-payload purge remains sufficient
- [x] 4.4 Update the local runbook and provider matrix to explain that local OCR plus a cloud model sends
      recognized text off-device while deterministic-only mode remains local
- [x] 4.5 Run formatting, typecheck, lint, focused/full tests, and strict OpenSpec validation
- [ ] 4.6 Complete an attended browser exercise with the synthetic fixture before exercising one
      explicitly approved real family document through the same preview-only/manual-review boundary

## 5. Qwen evidence, near-synonym matching, and baseline fusion

- [x] 5.1 Feed bounded Qwen image response `text` and accepted KIE evidence into the same semantic
      contract; keep PDF input limited to bounded `processed_text`, title, and KIE scalars without
      claiming complete transcription
- [x] 5.2 Run at most one selected-provider semantic call after either Qwen success or local fallback
      only with fresh recognized-text consent; never send source bytes to that provider or start a
      second OCR/parser, cross-OCR cloud fallback, or repair call
- [x] 5.3 Generalize direct/semantic fusion so direct values survive semantic absence/failure, semantic
      may fill a direct gap, equal values become agreement, disagreements remain conflicts, and Qwen
      fields from an initially unknown document remain latent until grounded semantic classification
- [x] 5.4 Require meaningful label-bearing evidence and prevent one evidence set from filling different
      domains; retain high-precision normalized aliases while preserving unfamiliar same-row evidence
      for semantic matching without deterministic assignment
- [x] 5.5 Add synthetic positive/negative regressions and update ADR, runbook, architecture,
      traceability, proposal, tasks, and specs while retaining preview-only/manual-review boundaries;
      do not claim a new live canary

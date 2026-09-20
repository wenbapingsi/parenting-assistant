## Why

The supervised local Alpha currently has two document-shaped outputs: positioned OCR words and a
Qwen result that already contains ASQ-3 business fields. Neither is a loss-preserving, provider-neutral
document model. Table rows, cells, reading order, source locations, parser identity, and optional
confidence therefore cannot be carried consistently into later document classification and business
schema mapping.

The next foundation slice should introduce that neutral boundary and prove that one local Docling
Serve adapter can populate it for representative ASQ-3 and child health-exam layouts. This is a
document-normalization contract exercise, not a claim that the Alpha can extract or store health-exam
facts.

> Historical boundary: this proposal records the completed foundation slice as it was accepted.
> `enable-local-alpha-docling-document-flow` later supersedes only its deliberate non-composition
> boundary by connecting Docling to the exact local Alpha ASQ-3 preview. It does not add a generic or
> health-exam Business Schema and does not weaken the transient RawDocument contract.

## What Changes

- Add a strict, versioned `RawDocument v1` model for admitted PDF, JPEG, and PNG sources. It preserves
  contiguous pages, canonical reading order, normalized page locations, typed text roles, tables,
  row/column spans, header flags, and nullable recognition confidence without exposing a business
  document type, form, command, or database destination.
- Add a provider-neutral, abortable `RawDocumentProvider` port with bounded source, output, timeout,
  cancellation, local/cloud execution, credential, and source-disclosure capabilities.
- Add one default-off `docling-serve` local adapter for the supervised Alpha. It may call only a
  code-validated loopback service, sends inline admitted bytes rather than a remote URL, validates the
  complete returned document, and returns fixed content-free failures.
- Treat Docling's local OCR/layout runtime as an explicit supervised-Alpha exception to the production
  rule that OCR must use an approved mature cloud service. The exception does not complete the
  production OCR provider task and must not enter a default or production composition.
- Add an app-internal, transient, currently uncomposed projection from RawDocument evidence to the
  existing deterministic ASQ mapper, plus synthetic contract fixtures for one ASQ-3 summary table and
  one child health-exam layout. The fixtures prove RawDocument structure, reading order, table-cell
  relationships, locations, conservative unknown-confidence handling, five preserved ASQ rows, and a
  health-exam result that remains `unknown` with zero ASQ candidates.
- Leave the Web UI, parser dropdown, provider vault, existing macOS Vision/Aliyun OCR path, Qwen parser,
  semantic matcher, ASQ-3 persistence, and all database schemas unchanged.

## Capabilities

### New Capabilities

- `local-alpha-raw-document-parsing`: Provider-neutral RawDocument normalization and one default-off,
  loopback Docling Serve adapter for supervised local contract validation.

### Modified Capabilities

- `document-ingestion`: Adds `RawDocument` between native/OCR/layout parsing and business
  classification/extraction, and records a supervised-local Docling exception without changing the
  production OCR requirement.

## Non-goals

- Adding Docling or the transient bridge to the current Web UI, document-parser selector, provider
  vault, ASQ-3 recognize action, or startup composition
- Running Docling and Qwen, PaddleOCR, macOS Vision, or Aliyun OCR together for one request
- Classifying, prefilling, reviewing, saving, confirming, or using a child health-exam report in an
  answer
- Adding a generic document inbox, batch ingestion, background jobs, reprocessing history, DOCX/web
  ingestion, object storage, a Business Schema registry, or a second persistent document type
- Persisting RawDocument, Docling JSON, OCR/layout derivatives, prompts, parser failures, or fixture
  contents
- Production enablement, production OCR approval, a real-family-document Docling canary, or evidence
  that Docling quality satisfies the P2 exit gate
- Replacing the TypeScript product stack with a Python application or reviving the historical Python
  prototype

## Dependencies

- Existing media-signature and size admission, provider metadata, timeout/cancellation, content-free
  provider errors, and `packages/providers` boundary
- A separately installed, version-pinned Docling Serve runtime reachable through an exact loopback
  coordinate when the adapter is explicitly constructed
- Repository-owned synthetic/redacted fixtures; no selected, retained, or user-provided family report
  is read by automated tests

## Rollout Assumptions

- `RawDocumentProvider` is additive and may exist before any product route consumes it.
- The app-internal projection is a deterministic contract-test bridge only. It calls neither a
  provider nor a repository and is not imported by a route, Web UI, startup composition, or save path.
- The local Alpha does not start, install, download models for, or health-check Docling automatically.
  A missing sidecar therefore cannot block `alpha:web` or change the existing local/Qwen behavior.
- Docling model/runtime artifacts are installed before a supervised exercise. Document processing
  itself uses only the validated loopback coordinate; no document URL or source bytes are sent to a
  cloud provider by this adapter.
- Synthetic tests use injected transport or deterministic Docling-shaped responses. At this
  foundation checkpoint a separately attended local sidecar canary remained required; the follow-up
  product-flow change fulfilled it on 2026-09-11 with non-PII generated input and no recorded text.
- The health-exam fixture remains a normalization fixture. Until a later reviewed schema, form,
  authorization, lifecycle, and storage change exists, its business type and destination remain
  unsupported.
- This remains an attended one-machine Alpha with `productionReady=false`.

## Breaking-change Impact

- The change adds exports to `packages/providers` but does not modify existing `OcrProvider`,
  `DocumentParsingProvider`, Web API, browser, vault, report, or database contracts.
- No migration is required. No existing parser selection is added, removed, or reinterpreted.
- `RawDocument v1` is a new strict contract. Later incompatible element, location, or table semantics
  require a new schema version rather than silently changing v1.

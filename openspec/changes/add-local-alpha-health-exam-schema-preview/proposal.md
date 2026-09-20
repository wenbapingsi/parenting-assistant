## Why

> Historical scope note: this preview-only change is superseded for persistence and answer context by
> `add-local-alpha-health-exam-lifecycle`. Its zero-write statements still describe the preview action
> itself, not the current health-exam tab as a whole.

The supervised local Alpha can normalize PDF/JPEG/PNG sources to `RawDocument v1`, but its only
business document contract is still the ASQ-3 form. A health-exam layout can therefore preserve rows
and cells without giving the user any way to verify document classification, field aliases, unit
normalization, or schema quality against a real report.

The next slice should make business understanding independently versioned and testable. It should
register one child-health-exam schema beside ASQ-3, consume either local OCR or local Docling evidence,
and expose a review-only Web preview. This creates a practical place to improve aliases and validation
rules without coupling them to a parser. Persistence and assistant answer context remain a later,
separately reviewed slice.

## What Changes

- Add a code-owned `local-business-schema-registry-v1` with separate `asq3-report/v1` and
  `child-health-exam/v1` definitions. Each schema owns its document aliases, stable field paths, data
  kinds, units, bounds, required flags, and an allowlisted draft destination.
- Add a health-exam understanding layer for exam date, age in months, height/length, weight, head
  circumference, tooth count, printed assessment, and follow-up date. Deterministic extraction reads
  aliases from the schema registry and normalizes only directly supported units and dates.
- Optionally call the currently selected approved generation provider, after per-request recognized-
  text consent, to classify synonymous labels and propose evidence-grounded values. Model output cannot
  invent fields, destinations, commands, or writes; conflicts stay uncertain.
- Add authenticated health-exam processing-status and preview APIs. The preview accepts one admitted
  PDF/JPEG/PNG up to 8 MiB, supports local Docling or local OCR, and falls back from Docling only to
  local OCR with explicit provenance.
- Add a “健康体检” child-profile tab that previews the original, applies validated suggestions only to
  empty fields, and visibly states that this slice does not save to PostgreSQL or feed assistant
  answers.
- Update the architecture, requirements/specification, runbook, retention policy, provider matrix,
  traceability, and regression tests for this review-only boundary.

## Capabilities

### New Capabilities

- `local-alpha-health-exam-schema-preview`: A versioned, parser-neutral child-health-exam Business
  Schema and attended local real-file preview through OCR/RawDocument evidence.

### Modified Capabilities

- `document-ingestion`: Adds the first second-document-type Business Schema consumer after
  RawDocument normalization while leaving durable ingestion, originals, lifecycle, and answer context
  open.
- `local-alpha-raw-document-parsing`: Allows health-exam RawDocument evidence to enter a dedicated
  review-only schema mapper; the neutral provider contract and transient derivative policy remain
  unchanged.

## Non-goals

- Saving, confirming, versioning, deactivating, deleting, or listing health-exam records or originals
- Using health-exam values in model context, growth charts, alerts, diagnosis, medical advice, or
  trend interpretation
- A generic document inbox, user-authored schemas, runtime schema upload, schema-generated forms,
  DOCX/web input, batch jobs, queues, retries, or reprocessing history
- Sending a health-exam original to Qwen document parsing, another cloud OCR service, or the selected
  generation model
- Persisting RawDocument, OCR text, evidence IDs, semantic prompts/responses, previews, or parser
  failures
- Production composition, production OCR approval, remote/LAN access, or representative accuracy
  claims

## Dependencies

- Existing admitted ASQ source envelope, local Vision OCR provider, exact-loopback Docling provider,
  RawDocument v1 evidence projection, provider-admin generation snapshot, session/CSRF checks, and
  child-profile Web shell
- Existing two-adult consent and supervised-machine prerequisites in the local real-text runbook

## Rollout Assumptions

- Docling remains an explicitly started, pinned, local-only sidecar. Its Web “available” state means
  the adapter is composed, while actual readiness is checked by the parse request.
- The browser retains the selected file only for the current page and original preview. Reloading,
  logging out, switching session, replacing the file, or resetting discards the preview.
- The schema's `child_health_exam_draft` destination is an allowlisted future business target, not a
  claim that the repository or persistence command exists in this slice. The API separately returns
  `persistenceAvailable=false` and the Web UI exposes no save action.
- Real family reports may be used only for attended product learning after the existing consent and
  provider-review prerequisites. Automated tests remain synthetic.
- This remains `productionReady=false`.

## Breaking-change Impact

- Existing ASQ-3 routes, persistence, parser selection, and answer context are unchanged.
- The new health-exam routes and third child-profile tab are additive. No database or vault migration
  is required.
- `local-business-schema-registry-v1` is a new code-owned contract. Incompatible field semantics
  require a new schema version instead of silently changing stored meaning.

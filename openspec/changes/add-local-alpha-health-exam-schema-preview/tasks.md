## 1. Business Schema and understanding — `local-alpha-health-exam-schema-preview`

- [x] 1.1 Add a provider-neutral `local-business-schema-registry-v1` containing the accepted ASQ-3
      definition and a new `child-health-exam/v1` definition with stable fields, aliases, kinds, units,
      bounds, required flags, and allowlisted future draft destination
- [x] 1.2 Add deterministic health-exam classification/extraction driven by schema aliases, with valid
      date/month/unit normalization, range checks, conflicts, missing fields, and explicit unknown
      routing
- [x] 1.3 Add optional selected-generation-provider semantic synonym matching with per-request consent,
      strict schema output, current-evidence grounding, deterministic/model fusion, and no command or
      persistence authority
- [x] 1.4 Support both OCR results and strict RawDocument evidence without adding provider-specific
      fields to the business schema

## 2. Authenticated preview API — `local-alpha-health-exam-schema-preview`, `document-ingestion`

- [x] 2.1 Add an authenticated processing-status route that reports schema/parser/model capability,
      PDF/JPEG/PNG and 8 MiB limits, and exact `persistenceAvailable=false`
- [x] 2.2 Add a CSRF-protected health preview route for explicitly selected local OCR or local Docling,
      including abort handling and one Docling-to-local-OCR fallback with fixed provenance
- [x] 2.3 Return only validated candidates and safe provenance; omit source text, RawDocument,
      provider-native output, evidence IDs, prompts, raw failures, and every repository write

## 3. Web real-file exercise — `local-alpha-health-exam-schema-preview`

- [x] 3.1 Add a “健康体检” child-profile tab with admitted file picker, local parser selector, original
      PDF/image preview, schema/routing/model result, and editable v1 fields
- [x] 3.2 Apply only suggested values to empty controls, preserve manual entries, identify uncertain or
      missing fields, reject stale responses, and discard transient state on reset/session change/page
      exit
- [x] 3.3 State visibly that this slice performs real-file parsing/prefill only and has no database save,
      confirmation, history, growth interpretation, or assistant context

## 4. Verification and documentation — `local-alpha-health-exam-schema-preview`, `document-ingestion`

- [x] 4.1 Add registry, deterministic/semantic, RawDocument, API, privacy, and Web asset regression tests
- [x] 4.2 Update product architecture, base document-ingestion requirements/design, README, provider
      matrix, data-retention policy, implementation traceability, and local real-text runbook
- [x] 4.3 Add this change to strict OpenSpec validation and run focused format, type, test, and spec
      validation checks
- [ ] 4.4 In an attended session after both-adult/provider prerequisites are confirmed, exercise one
      real health-exam report through local Docling and/or local OCR, compare every candidate with the
      original, and record only content-free quality observations

## 5. Historical follow-up (delivered by `add-local-alpha-health-exam-lifecycle`)

- [x] 5.1 Design encrypted health-exam source/record persistence, draft/version/confirmation lifecycle,
      correction provenance, list/edit/delete operations, and authorization
- [x] 5.2 Add a minimal confirmed-health-record projection to new assistant turns only after the
      lifecycle and medical-context review are accepted

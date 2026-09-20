## 1. RawDocument contract — `local-alpha-raw-document-parsing`

- [x] 1.1 Define strict `RawDocument v1` schemas and types for source metadata, contiguous pages,
      ordered text/table elements, cells/spans/header flags, normalized locations, nullable confidence,
      request-local IDs, and aggregate resource bounds
- [x] 1.2 Add the abortable `RawDocumentProvider` request/result/capability port without document kinds,
      business fields, storage destinations, repositories, or application imports
- [x] 1.3 Add positive and negative contract tests for MIME/source bounds, pages, IDs, reading order,
      locations, tables, spans, confidence, aggregate text/cell limits, extra properties, timeout, and
      cancellation

## 2. Local Docling adapter — `local-alpha-raw-document-parsing`

- [x] 2.1 Implement one default-off Docling Serve adapter with an exact literal-loopback coordinate,
      inline fixed-name PDF/JPEG/PNG transport, no redirect/remote URL/credentials, and bounded request,
      response, and deadline behavior
- [x] 2.2 Normalize untrusted Docling text/layout/table/page objects into RawDocument v1, converting only
      valid locations/confidence and rejecting provider-specific or structurally invalid output
- [x] 2.3 Cover exact request shape, mapping, unavailable service, status/content-type/JSON/output bounds,
      timeout, cancellation, sanitized error, buffer cleanup, and zero retry/repair/secondary-provider
      behavior with injected transport
- [x] 2.4 Keep normal `alpha:web`, Web UI/parser catalog, provider vault, default API/worker, existing
      OCR/Qwen/semantic paths, and every database contract unchanged; add a static/composition negative
      test if construction boundaries need executable proof

## 3. Synthetic document-shape verification — `local-alpha-raw-document-parsing`

- [x] 3.1 Add a repository-owned synthetic ASQ-3 fixture/result and an app-internal, transient,
      uncomposed bridge that preserves five distinct domain-score rows, including duplicate score
      values, when projecting RawDocument evidence into the existing no-model ASQ mapper
- [x] 3.2 Add a repository-owned synthetic child health-exam fixture/result that preserves date and
      metric/value/unit table relationships while producing zero ASQ candidates and `unknown`, with no
      health-exam type, prefill, route, save, profile, or answer-context support
- [x] 3.3 Record only contract-level page/element/table/cell/evidence assertions and content-free
      outcomes; do not use a selected, retained, or user-provided family document in tests, and do not
      call a provider or repository from the bridge

## 4. Architecture, operations, and rollout — `local-alpha-raw-document-parsing`, `document-ingestion`

- [x] 4.1 Record the TypeScript/sidecar boundary, RawDocument pipeline position, production-cloud OCR
      rule, explicit supervised-local Docling OCR exception, and deferred Business Schema work in the
      proposal, design, spec, ADR, product architecture, and base document-ingestion material
- [x] 4.2 Update README, implementation traceability, provider matrix, retention policy, and local Alpha
      runbook without claiming a UI path, database change, health-exam support, production approval, or
      a real-sidecar canary
- [x] 4.3 Add this change to the repository's strict OpenSpec validation command; run formatting,
      typecheck, lint, focused/full tests, and strict OpenSpec validation before checking completed tasks
- [x] 4.4 Start the pinned Docling Serve CPU v1.32.0 digest and run one attended non-PII synthetic local
      canary: provider version 1.10.0, 2,590-byte generated PNG, status ok, one page, three elements/
      text elements, 48 characters and zero tables; warm command wall 5.82 s including provider build,
      with post-run snapshot CPU 8.89%, 1.218 GiB/effective 7.748 GiB memory and 46 PIDs; no family source
      or recognized text was recorded and these snapshot values are not benchmarks

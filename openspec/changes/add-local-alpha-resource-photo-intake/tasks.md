## 1. Provider capability

- [x] 1.1 Define bounded toy/book photo identity-anchor contracts, evidence, limits, metadata, and errors
- [x] 1.2 Implement the fixed Qwen visual adapter with strict structured output and approved data handling
- [x] 1.3 Cover MIME/magic/size, timeout/cancel, classification, insufficient evidence, and invalid output

## 2. Local Alpha API

- [x] 2.1 Expose redacted resource-photo capability status from approved Qwen credentials
- [x] 2.2 Add a strict consented transient preview route with one-to-three JPEG/PNG sources
- [x] 2.3 Keep file names local, strip JPEG/PNG metadata before disclosure, zero temporary bytes, map stable errors, and perform no persistence/catalog call

## 3. WebUI

- [x] 3.1 Add separate toy/book photo pickers, previews, removal, consent, recognition, and cancellation
- [x] 3.2 Show identity-candidate classification, confidence, per-field photo evidence, differences, and insufficient state
- [x] 3.3 Make explicit catalog enrichment the primary action, keep photo clues distinct from catalog data, and support clue-only empty-field fill
- [x] 3.4 Clear files, object URLs, candidates, and late responses on cancel/logout/identity or relevant view reset
- [x] 3.5 Keep local file selection independent from cloud readiness and synchronize photo/catalog capability status after login, source navigation, and provider changes
- [x] 3.6 Recommend ready Qwen for evidence-backed Chinese title-only clues only before manual provider choice, name the provider on every photo lookup action, and keep Open Library zero-result retry explicit

## 4. Verification and documentation

- [x] 4.1 Add provider, admin, API, browser, negative disclosure, stale-response, and zero-write tests
- [x] 4.1a Add a title-only book-cover contract test, code-derived sufficiency coverage, legacy contradictory-boolean browser compatibility, and the book-specific no-anchor message
- [x] 4.1b Cover Qwen recommendation readiness/ISBN/manual-choice gates, zero requests before click, one request after click, and explicit Open Library zero-result retry
- [x] 4.2 Update requirements, architecture, traceability, retention/provider notes, README, and runbook
- [x] 4.3 Pass typecheck, lint, format, repository checks, complete tests, and strict OpenSpec validation
- [ ] 4.4 Complete attended identity-anchor plus catalog-enrichment testing with a labeled toy, an unlabeled generic toy, a title-only Chinese book cover, and a Chinese book cover/copyright/ISBN set

## 5. Follow-up

- [ ] 5.1 D1.3B: encrypted local primary photo/gallery, thumbnailing, EXIF removal, lifecycle, purge, and export
- [ ] 5.2 D1.3C: live barcode/ISBN scanning, batch intake, multi-object splitting, and quality evaluation set

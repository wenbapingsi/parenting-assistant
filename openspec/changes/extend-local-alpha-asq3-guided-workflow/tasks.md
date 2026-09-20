## 1. Contract and persistence — `local-alpha-asq3-guided-workflow`

- [x] 1.1 Define strict draft-update, optional source-replacement, exact report-selector, OCR-preview,
      and encrypted turn-envelope v2 types with bounded public errors
- [x] 1.2 Add the ordered post-`0008` migration that admits guarded draft payload/source updates,
      updates the transition trigger, adds household-scoped RLS and narrow column grants, and advances
      the purge ledger without adding conversation/report columns
- [x] 1.3 Advance exact catalog/ledger attestation, runtime composition, purge, bootstrap/volume markers,
      upgrade, offline evidence, archive, and PostgreSQL 17 live coverage

## 2. Draft editing and preview — `local-alpha-asq3-reports`, `local-real-text-alpha`

- [x] 2.1 Implement repository and API compare-and-swap draft editing with optional atomic source
      replacement, exact replacement replay, and fixed stale/conflict behavior
- [x] 2.2 Add Web draft editing, dirty/conflict state, reset review acknowledgement after every field or
      source change, and preserve prior authoritative state on failure
- [x] 2.3 Add transient JPEG/PNG and sandboxed PDF preview, response metadata validation, download
      fallback, object-URL cleanup, and stale-session/identity defenses
- [x] 2.4 Cover edit without replacement, replacement/replay/conflict, confirmed immutability, spouse
      permissions, malformed input, and source preservation/round-trip in focused repository/API/Web
      tests

## 3. Provider-neutral OCR suggestions — `local-alpha-asq3-guided-workflow`

- [x] 3.1 Add exact local-Alpha `local|aliyun` selection with local default, effective-provider status,
      no automatic fallback, dedicated Aliyun credentials, and independent family-data approval gates
- [x] 3.2 Implement the provider-neutral port and macOS Vision local JPEG/PNG adapter plus bounded
      transient PDF rendering (20 pages, 200 DPI, no embedded-text parsing or durable pages); compose
      Aliyun as the optional image-only cloud adapter and reject cloud PDF/BMP before invocation
- [x] 3.3 Implement a versioned conservative ASQ field mapper with bounded locations, nullable provider
      confidence, suggested/uncertain/missing states, conflicts, and no zone calculation
- [x] 3.4 Add Web extraction consent/action, candidate markings and corrections, mandatory post-result
      source review, fixed retry/manual fallback, and stale-result invalidation
- [x] 3.5 Cover provider selection/no fallback, local availability and media bounds, bounded PDF
      behavior, Aliyun approval and PDF/BMP preflight, mapper/confidence semantics, bounded public
      response, transient buffers, and no automatic write in focused tests

## 4. Confirmed report model context — `local-alpha-conversation-workspace`

- [x] 4.1 Add a zero-or-one active confirmed report selector to new-conversation state without creating
      an empty conversation or allowing draft/deactivated/cross-household reports through the composed
      application path
- [x] 4.2 Resolve the exact report at application preflight and project only interval/date/five
      score-zone pairs into the generation context
- [x] 4.3 Persist report/version plus `usedForGeneration` in encrypted request envelope v2, derive the
      local Alpha binding from the first turn, retain legacy v1 support, and preserve stored provenance
      on replay
- [x] 4.4 Make a conversation read-only for a continuation whose preflight observes bound-report
      deactivation/corruption/absence, while preserving history and forbidding deliberate substitution
      or context-free continuation
- [x] 4.5 Render authorized report coordinates and stored generation-path state, and clear selector/
      binding state on logout, expiry, identity switch, deletion, and new-conversation reset
- [ ] 4.6 Before production use, add database-native household-consistent report references and an
      immutable conversation binding, a transactional deactivation/revocation/stop-use provider fence,
      concurrent first-turn single-flight, and stronger provider transport evidence if product copy
      needs to claim upstream receipt

## 5. Verification and handoff

- [x] 5.1 Update README, provider matrix/ADR references, privacy/retention documentation, and local Alpha
      runbook with local/Aliyun switching, local PDF bounds, cloud PDF manual fallback, confidence
      semantics, human-review gates, and Alpha binding/provenance limits
- [x] 5.2 Run focused repository/API/Web/core/provider tests, TypeScript, ESLint, migration checks, and
      PostgreSQL 17 migration/RLS/purge tests
- [x] 5.3 Run strict validation for this OpenSpec change after aligning the contract to the implemented
      local Alpha boundary
- [x] 5.4 Run the final whole-repository `npm run check` after all concurrently edited files settle
- [ ] 5.5 In an attended WebUI session with cloud approval false, exercise a real local JPEG/PNG and
      bounded PDF, then review/save/wife-confirm and start one report-bound real-model conversation
- [ ] 5.6 Manually verify PDF preview/local OCR/manual fallback, source replacement, stale-version
      conflict, report deactivation read-only behavior, generation-path badges, conversation deletion,
      and stop-use; optionally test Aliyun JPEG/PNG only after separate approval

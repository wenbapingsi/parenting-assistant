## 1. Answer-policy routing

- [x] 1.1 Route bounded recent resource evaluations using “怎样/怎么样/好不好” to `brief` with the
      existing 80–160 target and 320 hard maximum
- [x] 1.2 Keep “怎样做/培养/引导/安排/改善”等 action requests in `guided`, with detailed and safety
      precedence unchanged
- [x] 1.3 Add focused positive and adjacent-negative policy tests for both text-only and exact-target
      resource requests

## 2. Grounded child-resource fallback

- [x] 2.1 Implement a deterministic latest-event selector and closed Chinese labels for the allowlisted
      observation stages
- [x] 2.2 Produce a bounded answer only for retrieved, generation-attempted, non-health resource turns with
      invalid output, timeout/explicit upstream unavailability, intent mismatch, or presentation-limit
      failure; exclude authentication, configuration, `rate_limited`, explicit rejection, cancellation,
      provider abort, post-safety rejection, and unknown exceptions
- [x] 2.3 Exclude play/reading modes, comprehension signals, notes, and other free text; omit unknown stages,
      distinguish no-event from no-resource; remove ASCII C0/DEL, C1, bidi/format controls and `“”《》`,
      collapse whitespace, enforce the 80-character label bound, re-run output safety, and prevent
      mastery/health inference
- [x] 2.4 Preserve `provider_fallback`, the actual internal failure reason, and provider-context provenance;
      do not retry or switch providers

## 3. Failure observability and Web presentation

- [x] 3.1 Add internal `presentation_limit_exceeded` separately from JSON/schema `invalid_output`; use
      `0015` to extend the persistence constraint and make downgrade fail closed when evidence exists
- [x] 3.2 Keep both internal reasons mapped to public `provider_response_invalid` and prove raw provider/family
      prose is absent from API errors, logs, and diagnostic persistence
- [x] 3.3 Render new grounded provider fallbacks only when the source/provenance/failure tuple and fixed-prefix
      signature agree;
      keep known and unrecognized historical generic fallback text on its existing error presentation
- [x] 3.4 Cover immediate POST, history refresh, exact replay, restart, and legacy generic-fallback behavior

## 4. Documentation and rollout

- [x] 4.1 Update child-resource requirements, product architecture, implementation traceability, and the local
      real-text Alpha runbook
- [x] 4.2 Run focused policy/orchestrator/core/API/Web-asset/migration tests and the repository-wide automated
      suite; do not count the pending immediate POST, refresh, replay, restart, or real-provider browser matrix
- [x] 4.3 Run strict OpenSpec validation for this change and the repository validation list
- [ ] 4.4 With an existing real play/reading event, exercise successful and forced-invalid provider turns in
      the WebUI; verify the useful fallback, source panel, refresh, and replay without creating duplicate events

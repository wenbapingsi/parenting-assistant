## 1. Provider and custody foundations

- [x] 1.1 Add fixed MiniMax, Qwen, GLM, and Kimi Chat Completions adapters with strict structured
      output, cancellation, bounded payloads, and no fallback
- [x] 1.2 Add a separate owner-only, atomically written local provider vault with restart tests
- [x] 1.3 Add a selected-provider router that snapshots exactly one configured adapter per request
- [x] 1.4 Harden MiniMax JSON parsing and return only fixed content-free fallback diagnostics to the
      local Alpha Web UI
- [x] 1.5 Reduce prompt-only MiniMax format drift with a complete runtime output example,
      low-variance sampling, bounded wrapper normalization, and metadata/content separation

## 2. Local management product loop

- [x] 2.1 Allow `alpha:web` to start without any provider credential
- [x] 2.2 Add authenticated provider status, save, synthetic connection-test, and selection routes
- [x] 2.3 Add Web UI controls that never echo or retain API keys in browser storage
- [x] 2.4 Make the selected provider visible and disable submission until one is selected

## 3. Verification and handoff

- [x] 3.1 Test route authorization, strict request schemas, credential redaction, switching, restart,
      no-selection behavior, and no cross-provider fallback
- [x] 3.2 Update the environment example, provider matrix, ADR, and local runbook
- [x] 3.3 Run repository checks and exercise the browser flow on loopback HTTPS
- [x] 3.4 Keep the UI and documentation explicit that this remains a local Alpha with
      `productionReady=false`

## 1. Contract and persistence

- [x] 1.1 Add lifecycle/history and per-turn profile-provenance contracts with strict bounded parsing
- [x] 1.2 Add ordered `0006` up/down migration, exact catalog attestation, grants, RLS, and ledger upgrade
- [x] 1.3 Preserve confirmation evidence and implement monotonic bounded history reads
- [x] 1.4 Implement idempotent CAS draft discard and wife-only confirmed-profile deactivation
- [x] 1.5 Persist nullable `childProfileVersionUsed` with exact reply-source invariants and replay behavior

## 2. Conversation and API

- [x] 2.1 Record a version only for provider/provider-fallback attempts whose adapter input received a
      confirmed profile
- [x] 2.2 Add authenticated discard/deactivate routes and bounded history/capability projection
- [x] 2.3 Extend every turn response with explicit nullable child-profile version provenance
- [x] 2.4 Prove confirmed-only provider projection, profile changes, deactivation, fallback, and local-only
      behavior with injected provider tests

## 3. Web product loop

- [x] 3.1 Add discard-draft and wife-only deactivate controls with explicit confirmation and recovery
- [x] 3.2 Render the newest ten profile revisions and fixed retirement-reason labels
- [x] 3.3 Add **Prepare profile test** to prepare, focus, and prefill a new unsent conversation
- [x] 3.4 Render and restore exact structured-profile provenance on every reply

## 4. Verification and handoff

- [x] 4.1 Upgrade fresh and existing disposable PostgreSQL 17 databases and exercise RLS/lifecycle/down
- [x] 4.2 Run Web, API, core, DB, migration, formatting, typecheck, lint, strict OpenSpec, and full tests
- [x] 4.3 Update README/runbook with lifecycle meaning, profile provenance, upgrade, and supervised live test
- [x] 4.4 Keep OCR, documents, growth facts, streaming, batch Eval, and general Skills absent; keep
      `productionReady=false`

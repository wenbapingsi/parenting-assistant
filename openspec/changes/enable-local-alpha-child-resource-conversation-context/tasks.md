## 1. Intent and bounded read model

- [x] 1.1 Define explicit toy-progress, book-reading, book-comprehension, and mixed-progress intents
- [x] 1.2 Add principal-scoped read ports with a five-resource and five-event global projection budget
- [x] 1.3 Keep unrelated, catalog-advice, and health requests on the zero-read path
- [x] 1.4 Distinguish retrieved, no-match, and unavailable outcomes without treating failures as empty data

## 2. Generation and factual boundaries

- [x] 2.1 Add a separate structured child-resource context to the Agent contract
- [x] 2.2 Remove resource/event IDs, external URLs, and unselected records from provider projection
- [x] 2.3 Constrain answers to dated family observations and prohibit diagnosis, age-standard, or automatic mastery claims
- [x] 2.4 Keep public knowledge retrieval separate from private family resource records

## 3. Turn provenance and lifecycle

- [x] 3.1 Persist encrypted intent, status, disclosure boundary, resource label/version snapshots, and selected event coordinates
- [x] 3.2 Preserve identical provenance across exact replay, refresh, and restart while decoding older turns as null
- [x] 3.3 Exclude prior resource-backed turns from later provider history so deleted records cannot re-enter generation
- [x] 3.4 Cover child-resource provenance in validation, archive/quarantine/restore, purge, and composition checks

## 4. API and WebUI

- [x] 4.1 Add a required nullable `childResourceContext` projection to every workspace turn response
- [x] 4.2 Map persisted generation-use state to public disclosure values without exposing the internal boolean
- [x] 4.3 Render deterministic badges and expandable source/status panels without displaying internal IDs
- [x] 4.4 Clear source UI on retry, logout, expiry, and identity changes and render dynamic labels as text only

## 5. Verification and documentation

- [x] 5.1 Add intent, selector, Agent, repository, API, and browser contract tests
- [x] 5.2 Update requirements, architecture, traceability, retention, provider matrix, runbook, and README
- [x] 5.3 Pass targeted tests, typecheck, lint, repository checks, and strict OpenSpec validation
- [ ] 5.4 Complete attended real-provider acceptance with saved Chinese toys/books, no-match, fallback, replay, restart, account switch, and deletion

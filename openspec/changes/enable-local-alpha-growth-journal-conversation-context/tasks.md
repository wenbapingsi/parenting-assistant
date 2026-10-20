## 1. Intent and repository reads

- [x] 1.1 Add narrow read-only interest, routine, and growth-journal intents with mutation/health/resource exclusions
- [x] 1.2 Add principal-scoped active-only assistant reads with stable ordering and a maximum of five records
- [x] 1.3 Add exact active journal ID/version reads for source-bound follow-up
- [x] 1.4 Return distinct retrieved, no-match, and unavailable outcomes without treating failure as empty data

## 2. Agent and conversation pipeline

- [x] 2.1 Add a separate bounded growth-journal Agent context without internal IDs or versions
- [x] 2.2 Restrict confirmed profile facts to identity fields whenever native journal context is present
- [x] 2.3 Require dated-observation language and at least two dates before describing change
- [x] 2.4 Keep no-match/unavailable local and make knowledge/provider call counts zero
- [x] 2.5 Exclude journal-backed turns from ordinary provider history and fail closed on exact follow-up drift

## 3. Persistence and lifecycle

- [x] 3.1 Extend the encrypted turn request envelope to v7 with bounded journal provenance
- [x] 3.2 Decode v1-v6 as null and include v7 provenance in replay equality/conflict checks
- [x] 3.3 Preserve exact provenance across refresh/restart without rewriting on update, archive, or deletion
- [x] 3.4 Keep existing stop-use, purge, archive, restore, and composition boundaries unchanged

## 4. API and WebUI

- [x] 4.1 Add a required nullable strict growth-journal source projection to workspace turn responses
- [x] 4.2 Render Chinese badges and expandable source/status panels without visible internal IDs or enum names
- [x] 4.3 Open only the exact current journal and explain version drift, archive, deletion, or access loss
- [x] 4.4 Clear or discard source UI across retry, logout, expiry, account switch, and late responses

## 5. Verification and documentation

- [x] 5.1 Add intent, repository, Agent, core, persistence, API, and Web asset regression tests
- [x] 5.2 Update requirements, architecture, traceability, retention, provider matrix, runbook, and README
- [x] 5.3 Pass focused suites, typecheck, lint, format, repository checks, and strict OpenSpec validation
- [ ] 5.4 Complete attended real-provider acceptance for recent/latest/no-match, edit/archive/delete, replay, restart, and two accounts

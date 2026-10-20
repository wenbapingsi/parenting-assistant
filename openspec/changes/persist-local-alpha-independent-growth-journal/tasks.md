## 1. Persistence

- [x] 1.1 Add ordered `0016`, protected journal schema, FORCE RLS, exact grants, transition guard,
      purge/offline coverage, fail-closed rollback, and runtime attestation
- [x] 1.2 Implement principal-scoped encrypted repository list/get/create/update/archive/restore/delete
      with stable pagination, idempotency, CAS, capacity, and confirmed-profile date validation
- [x] 1.3 Add repository, migration, RLS, purge, upgrade, offline, and exact-contract tests

## 2. API and WebUI

- [x] 2.1 Add strict authenticated/CSRF journal collection and exact-resource routes with fixed public
      errors and no provider/OCR/knowledge calls
- [x] 2.2 Replace the current journal editor with native list/detail/create/edit/archive/restore/delete,
      lifecycle/date filters, load-more pagination, independent dirty/busy/abort state, and failure retention
- [x] 2.3 Keep provenance-bearing confirmed legacy profile observations in a separate bounded read-only
      compatibility section and stop the current Web from writing observation-draft for new journal entries
- [x] 2.4 Cover spouse authority, malformed requests, idempotency, stale versions, missing identity,
      lifecycle, pagination, account switching, refresh, and legacy compatibility in automated tests

## 3. Documentation and verification

- [x] 3.1 Update product architecture, requirements, retention policy, traceability, provider boundary,
      README, runbook, and OpenSpec without claiming legacy migration or assistant use
- [x] 3.2 Run formatting, typecheck, lint, focused/full tests, repository/local-pilot/Web checks, migration
      upgrade, and strict OpenSpec validation
- [x] 3.3 Upgrade and restart the local Alpha, then verify the current journal route loads against `0016`
- [ ] 3.4 In an attended browser session, use both spouse identities to create, edit, archive, restore, and
      permanently delete a disposable journal entry; verify refresh/restart and legacy read-only display

## 4. Explicit follow-ups

- [x] 4.1 Move stable identity to an identity-only envelope and remove the staged first-observation coupling
- [ ] 4.2 Add reviewed legacy-to-native migration with provenance rather than implicit GET-time writes
- [x] 4.3 Add exact native-journal turn provenance before using native entries in assistant context
- [ ] 4.4 Add immutable ASQ-3/health-exam correction chains and the unified persistent import-review queue
      - The correction-chain half was delivered by `add-local-alpha-structured-report-correction-lineage`.
        A generic persistent import-review queue remains deferred; the four-source review inbox does not
        imply a background document-ingestion queue.

## 1. Storage and lifecycle — `local-alpha-health-exam-lifecycle`

- [x] 1.1 Add canonical `child-health-exam/v1` validation, protected payload/source framing, bounded
      history, idempotent draft creation, optimistic draft revision, lifecycle errors, and latest
      confirmed lookup
- [x] 1.2 Add ordered migration `0010` with logical document discriminators, exact constraints/grants,
      protected transition rules, and empty-only rollback
- [x] 1.3 Extend runtime attestation, bootstrap/upgrade, stop-use/purge, offline receipts, cold archive,
      quarantine restore, and migration contract tests through `0010`

## 2. Authenticated API — `local-alpha-health-exam-lifecycle`

- [x] 2.1 Add bounded authenticated list/create/edit/source routes with strict source admission,
      reviewed-against-source acknowledgement, CSRF/idempotency/version checks, and no-store projections
- [x] 2.2 Add either-spouse draft discard and wife-only confirmation/deactivation with fixed,
      non-enumerating failures
- [x] 2.3 Report `persistenceAvailable=true` while keeping OCR/Docling preview as a separate zero-write
      operation

## 3. Web and answer context — `local-alpha-health-exam-lifecycle`

- [x] 3.1 Add save/update/reset, original preview/download, report history, role-appropriate actions,
      retryable states, and measurement comparison to the health-exam tab
- [x] 3.2 Clear file/object URL/stale request state across reset, logout, session changes, and page exit;
      preserve manually entered fields against preview overwrite
- [x] 3.3 Resolve the latest active confirmed report on each new generation request and project only
      exam date, age, height, weight, optional head circumference, and optional tooth count
- [x] 3.4 Prove provider input excludes source, filename, assessment, follow-up date, IDs, inactive rows,
      and drafts

## 4. Documentation and verification — `local-alpha-health-exam-lifecycle`

- [x] 4.1 Update product architecture, base requirements/design, README, retention policy, provider
      matrix, traceability, and local real-data runbook
- [x] 4.2 Add this change to strict OpenSpec validation and run focused repository/API/Web/conversation
      tests, TypeScript, ESLint, Prettier, repository checks, and the complete test suite
- [x] 4.3 Upgrade the current local Alpha database through `0010` and verify exact runtime attestation
- [ ] 4.4 In an attended browser session, upload a permitted real report, compare every prefilled value,
      save/edit it as a draft, switch to the wife, confirm it, send a new non-medical question through
      the selected real provider, then deactivate the synthetic/test record if it should not be retained

## 5. Explicit next change

- [ ] 5.1 Persist the exact health-exam version used by each generated turn and display that provenance
      without exposing additional report content
- [ ] 5.2 Replace the physical ASQ-named compatibility table with a generic structured-document relation
      only after an online migration/rollback design is accepted

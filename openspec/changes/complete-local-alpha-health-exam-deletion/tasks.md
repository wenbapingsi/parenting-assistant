## 1. Storage and authority

- [x] 1.1 Add an exact-version, wife-only repository delete operation for draft, confirmed, and
      superseded health-exam records
- [x] 1.2 Add ordered `0014` with exact predecessor checks, a health-kind-only DELETE RLS policy,
      reversible rollback, and purge-ledger advancement
- [x] 1.3 Advance database attestation, bootstrap/upgrade, offline evidence, archive/restore, and live
      migration inventories without changing existing reports

## 2. API and WebUI

- [x] 2.1 Add strict authenticated/CSRF `DELETE /pilot/v1/health-exams/:id` with exact version and
      literal permanent-deletion acknowledgement
- [x] 2.2 Add collection `canDelete`, wife-only report-card action, irreversible confirmation copy,
      busy/stale handling, editor cleanup, and source-preview revocation
- [x] 2.3 Cover unauthorized, malformed, stale, absent, wrong-kind, success, source absence, response
      shape, and static Web behavior in focused tests

## 3. Documentation and verification

- [x] 3.1 Update product architecture, requirements, traceability, retention policy, runbook, README,
      and OpenSpec with active-store deletion limits and E1.1 follow-up boundaries
- [x] 3.2 Run formatting, typecheck, lint, focused/full tests, repository checks, and strict OpenSpec
- [x] 3.3 Upgrade the attended local Alpha database through `0014`, restart the service, and perform
      a read-only runtime check that the wife collection advertises `canDelete=true`
- [ ] 3.4 Let the operator deliberately delete one disposable health-exam fixture in the browser and
      record the attended outcome without substituting a real family report

## 4. Explicit E1.1 follow-ups

- [ ] 4.1 Persist growth-journal entries independently from stable child identity and migrate legacy
      compatibility history without losing provenance
- [x] 4.2 Add immutable correction lineage and difference review for already confirmed ASQ-3 and
      health-exam reports instead of editing confirmed records in place

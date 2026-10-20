## 1. Storage and authority

- [x] 1.1 Add a wife-only, exact-version repository delete operation for all ASQ lifecycle states
- [x] 1.2 Add ordered `0011` migration with exact predecessor checks, DELETE RLS/grant, reversible
      policy rollback, and purge-ledger advancement
- [x] 1.3 Advance database attestation, bootstrap/upgrade, offline evidence, cold archive, restore, and
      live-test migration inventories without deleting existing records

## 2. API and WebUI

- [x] 2.1 Add strict authenticated/CSRF `DELETE /pilot/v1/asq3-reports/:id` with literal permanent
      acknowledgement and server-authoritative collection response
- [x] 2.2 Add `canDelete`, a wife-only report-card action, irreversible confirmation copy, busy/stale
      handling, and source-preview cleanup
- [x] 2.3 Cover unauthorized, stale, malformed, success, source absence, response-shape, and static Web
      behavior in focused tests

## 3. Documentation and verification

- [x] 3.1 Update product architecture, requirement/spec, traceability, retention policy, and local
      runbook with permanent-delete scope and residual-storage limits
- [x] 3.2 Run formatting, typecheck, lint, focused/full tests, strict OpenSpec, and a live Alpha `0011`
      migration plus exact runtime-contract audit
- [ ] 3.3 Let the operator choose and delete the intended duplicate in an attended browser session

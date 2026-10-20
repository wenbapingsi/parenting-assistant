## 1. Profile persistence (`local-child-profile-alpha`)

- [x] 1.1 Add strict four-field profile contracts, limits, non-future local-process calendar date
      validation, state projections, and fixed content-free errors
- [x] 1.2 Add the ordered profile-revision migration with constraints, indexes, RLS, least-privilege
      grants, exact schema attestation, and migration tests
- [x] 1.3 Implement principal-scoped PAF2-protected read, CAS draft-save, wife-only confirm, lost-response
      idempotency, and concurrency tests
- [x] 1.4 Extend household stop-use and purge tests to prove all profile revisions become unreadable and
      are physically removed

## 2. Authenticated Web product loop (`local-child-profile-alpha`)

- [x] 2.1 Add exact authenticated GET state, PUT draft, and POST confirm routes with active-authority,
      same-origin, CSRF, role, and error mapping tests
- [x] 2.2 Add the one-child manual Web form, draft/confirmed/version visibility, server-derived capability
      controls, and bounded client validation
- [x] 2.3 Test husband and wife save, husband confirm denial, wife confirmation, stale-version refresh,
      logout/session expiry, and no-file-control behavior

## 3. Confirmed conversation context (`local-real-text-alpha`)

- [x] 3.1 Add a required child-profile read port to conversation composition and read it only after
      active authority succeeds
- [x] 3.2 Project only confirmed nickname, UTC calendar age months, interests, and routine notes; test
      that draft values and birth date do not reach provider context
- [x] 3.3 Bind the same runtime profile repository into legacy OpenAI and dynamic provider composition,
      preserving the no-prior-turn-text rule
- [x] 3.4 Exercise a provider-backed test proving a newly confirmed profile affects a later new turn
      without relying on model wording as the privacy assertion

## 4. Verification and handoff (`local-child-profile-alpha`, `local-real-text-alpha`)

- [x] 4.1 Add the profile data-flow, provider projection, two-person workflow, and manual-entry-only
      boundary to the OpenSpec change and local runbook
- [x] 4.2 Update root documentation and ensure provider-review copy covers confirmed profile disclosure
- [x] 4.3 Run formatting, typecheck, lint, focused tests, exact migration/live tests where available, and
      strict OpenSpec validation
- [ ] 4.4 Restart the loopback Alpha and manually verify husband save → wife confirm → new personalized
      turn while PDF/image/OCR controls remain absent

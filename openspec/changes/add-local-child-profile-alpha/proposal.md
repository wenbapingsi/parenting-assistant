## Why

The local real-text Alpha can send and persist individual chat turns, but it cannot yet remember even
the baby's basic information across requests. Asking families to paste the same context into every
message prevents useful local product testing and risks treating unreviewed free text as trusted
memory.

This change adds the smallest durable child-profile loop: either spouse can save a structured draft,
the wife/family steward confirms it, and only the confirmed projection is available to later model
requests.

## What Changes

- Add one household-scoped baby profile with four manually entered fields: nickname, birth date,
  interests, and routine notes.
- Persist an encrypted draft and a separately retained confirmed snapshot with optimistic versioning.
- Add authenticated read, draft-save, and wife-only confirmation routes to the loopback Alpha.
- Add a Web UI form that shows draft/confirmed state and supports the two-person save-and-confirm
  workflow.
- Read the confirmed snapshot only after active authority succeeds, derive age in completed UTC
  calendar months, and send only nickname, age months, interests, and routine notes in subsequent
  family-sensitive model context. The birth date itself is never sent to a generation provider.
- Extend household deletion/purge and exact local database attestation to cover the new encrypted
  profile state.

## Capabilities

### New Capabilities

- `local-child-profile-alpha`: A single-household, single-child, manually entered draft and
  confirmation workflow for the local real-text Alpha.

### Modified Capabilities

- `local-real-text-alpha`: Later new turns may include the minimal confirmed child-profile projection;
  dynamically selected providers still receive no persisted prior-turn text.

## Non-goals

- PDF, Word, image, camera, OCR, ASR, or batch upload
- Automatic extraction from chat or documents
- Medical history, allergies, diagnoses, medication, growth measurements, corrected age, or clinical
  interpretation
- Multiple children, profile merging, arbitrary custom fields, or production management-center UX
- Provider-side memory, vector retrieval, conversation-history disclosure, or executable Skills

## Dependencies

- The existing exact local Alpha PostgreSQL runtime, PAF2 field protector, active-authority check,
  household deletion workflow, HTTPS same-origin session, and CSRF controls
- The fixed husband/admin and wife/family-steward bootstrap principals
- A configured and selected provider only when testing a later provider-backed chat turn; saving and
  confirming the profile itself performs no provider call

## Rollout Assumptions

- The feature remains opt-in through the existing `alpha:web` loopback-only composition and remains
  `productionReady=false`.
- Migration runs through the existing local Alpha migration ledger and must attest before the HTTPS
  listener becomes usable.
- Existing households initially have no draft and no confirmed profile. No legacy turn is parsed or
  imported.

## Breaking-change Impact

The conversation runtime gains a required child-profile read port, so every Alpha composition and test
double must bind that dependency explicitly. HTTP additions are additive. The database contract gains
one ordered migration; an existing Alpha database must apply it before the updated runtime passes exact
schema attestation.

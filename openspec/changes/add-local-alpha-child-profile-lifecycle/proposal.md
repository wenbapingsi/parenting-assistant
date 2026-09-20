## Why

The loopback Alpha can save and confirm one four-field child profile, but families cannot discard an
obsolete draft, stop injecting an incorrect confirmed profile, or tell which profile version entered
an older turn's generation-adapter input. That makes repeated real-provider testing ambiguous and leaves
the manual profile short of a maintainable product loop.

This change closes that loop before adding OCR, document ingestion, streaming, or a general Skill
runtime.

## What Changes

- Expose a bounded recent profile-history window while retaining immutable confirmation and retirement
  metadata until the household purge path removes all revisions.
- Let either active spouse discard the current draft with optimistic concurrency.
- Let only the wife/family steward deactivate the current confirmed profile so turns started after the
  successful mutation receive no child-profile facts.
- Record the confirmed profile version actually included in each provider attempt and expose it with
  the stored turn.
- Show profile history and turn-level profile provenance in the Web UI.
- Add a **Prepare profile test** action that prepares a clean new conversation with a fixed non-medical
  prompt without sending automatically; the eventual send reads the then-current confirmed version.
- Complete provider-backed contract tests and document the supervised real-provider verification path.

## Capabilities

### Modified Capabilities

- `local-child-profile-alpha`: Adds discard, deactivate, bounded history, and truthful lifecycle state.
- `local-alpha-conversation-workspace`: Adds per-turn child-profile version provenance and a clean
  profile-test journey.

## Non-goals

- Physical deletion of only the profile history; household purge remains the physical-erasure path
- Growth measurements, medical history, multiple children, or arbitrary custom facts
- PDF, Word, image, camera, OCR, ASR, batch upload, object storage, or retrieval
- Automatic provider calls, paid batch evaluation, model judging, analytics dashboards, or streaming
- General or dynamic Skills

## Rollout

The feature remains limited to the exact loopback `alpha:web` composition with
`productionReady=false`. Existing Alpha databases upgrade through one ordered migration. A real
provider call happens only when the authenticated user explicitly sends the prepared chat prompt.

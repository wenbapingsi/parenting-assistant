## 1. Conversation and turn persistence contract (`local-alpha-conversation-workspace`)

- [x] 1.1 Define strict conversation/provider/source/fallback/feedback contracts, bounded public
      projections, synthetic fixtures, and fixed content-free errors
- [x] 1.2 Add ordered `0005` up/down migrations that create `local_pilot_conversations`, add the required
      scoped foreign key and metadata to `local_pilot_turns`, create one legacy conversation per existing
      singleton turn, and refuse lossy down migration
- [x] 1.3 Add member-private FORCE-RLS policies for both tables, immutable provider/model binding
      enforcement, narrow runtime grants, indexes, and exact catalog/migration attestation; test
      unauthorized direct SQL and schema drift
- [x] 1.4 Extend the repository with bounded conversation list/detail and exact conversation-row lookup,
      testing pagination, title derivation, PAF2 reveal, ordering, legacy rows, and spouse isolation
- [x] 1.5 Implement idempotent same-transaction conversation-plus-first-turn creation and bound append
      persistence with original provenance; test cross-conversation, cross-provider, replay, rollback,
      and concurrent append invariants
- [x] 1.6 Implement fixed feedback replace/clear and parent-row conversation deletion, testing validation,
      RLS, append/delete serialization, foreign-key cascade completeness, cancellation, and uncertain
      outcomes
- [x] 1.7 Extend and prove the existing household purge removes conversation rows and every attached turn
      and inline field; update exact purge/live migration tests without treating per-conversation delete
      as storage-media erasure
- [x] 1.8 Add ordered `0007` to grant only `UPDATE(id)` plus a self-scoped, deny-all-write update policy
      needed by PostgreSQL conversation locking reads; prove repository locks succeed while ID and
      non-ID updates remain rejected, and synchronize exact catalog/offline migration attestation

## 2. Bound conversation orchestration (`local-alpha-conversation-workspace`)

- [x] 2.1 Add narrow selected-binding snapshot and exact stored-binding resolver ports to provider
      administration without exposing credentials or arbitrary destinations
- [x] 2.2 Make first-turn orchestration freeze one provider/model and validate returned metadata against
      it; test concurrent provider selection and configuration changes
- [x] 2.3 Make continuation load only the four newest same-member, same-conversation, same-provider/model
      turns and test exclusion of spouse, other-conversation, other-provider, legacy, and deleted rows
- [x] 2.4 Persist and replay original reply source plus fixed fallback category, remove `stored_replay` as
      an origin for workspace responses, and cover restart/exact-retry behavior
- [x] 2.5 Keep legacy private-turn routes isolated and bind all Alpha, synthetic, and test compositions to
      the expanded repository/provider contracts without enabling cross-provider history

## 3. Authenticated workspace API (`local-alpha-conversation-workspace`)

- [x] 3.1 Add bounded conversation index/detail routes with opaque member-scoped pagination and strict
      no-store response validation
- [x] 3.2 Add first-turn and bound-append routes with exact bodies, session authority, CSRF,
      principal-bound idempotency, provider readiness, and conflict mapping tests
- [x] 3.3 Add feedback PUT/DELETE routes with exact feedback/reason pairs, owner-only behavior, CSRF,
      and non-enumerating failure tests
- [x] 3.4 Add whole-conversation DELETE with explicit same-origin/CSRF admission, per-conversation
      operation serialization, commit-before-success, and append/delete race tests
- [x] 3.5 Extend API/socket/live tests for husband/wife isolation, restart restoration, stale sessions,
      stop-use denial, provider-binding failure, cancellation, and content-free errors

## 4. Local Web product loop (`local-alpha-conversation-workspace`)

- [x] 4.1 Add the responsive **My conversations** list, bound provider/model badge, bounded load-earlier
      controls, blank new-conversation state, and replace the ambiguous clear-view control
- [x] 4.2 Add independent list/detail/send/profile/provider/feedback/delete state and generation guards so
      refresh, logout, expiry, identity switching, and late responses cannot cross-render private data
- [x] 4.3 Restore the newest conversation after session recovery and render every turn's original source,
      provider/model, fixed fallback category, and selected feedback without browser body storage
- [x] 4.4 Add thumbs up and fixed-reason thumbs down with replace/clear, retry rollback, accessible
      controls, and no free-text collection
- [x] 4.5 Add deliberate delete-current-conversation UX plus separately labelled existing household
      stop-use, including truthful active-database deletion and pending-purge copy
- [ ] 4.6 Extend Web asset/security tests and add an executing DOM state test for refresh restoration,
      new first send, conversation switching, stale-response isolation, feedback rollback, and delete
      success/failure

## 5. Verification and rollout (`local-alpha-conversation-workspace`)

- [x] 5.1 Update the root README and local Alpha runbook with the conversation journey, provider-binding
      semantics, four-turn disclosure, feedback codes, legacy behavior, deletion limits, and recovery
- [x] 5.2 Add the new change to the repository OpenSpec validation script; run strict OpenSpec validation,
      formatting, typecheck, lint, focused unit/integration/live tests, and the full repository gate
- [x] 5.3 Apply `0005` to a disposable exact `0001`-through-`0004` database, restart the API, and verify
      conversation-table creation, turn foreign keys, immutable bindings, legacy backfill, restoration,
      and household purge
- [ ] 5.4 Confirm the selected real-provider review covers bounded prior-turn context, then manually smoke
      test on loopback HTTPS: new conversation, two-turn continuity, provider switch isolation, refresh,
      feedback, delete, logout/login, and both spouses
- [x] 5.5 Keep upload/OCR, streaming, search/rename/pin, cross-provider context, cross-provider
      fallback, free-text feedback, and a general Skills platform absent, and keep
      `productionReady=false`

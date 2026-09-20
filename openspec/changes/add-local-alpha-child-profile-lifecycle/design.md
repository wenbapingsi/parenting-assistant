## Context

Profile revisions currently use `draft`, `confirmed`, and `superseded`. Replacing a confirmed version
clears its confirmation metadata, current reads omit all history, and the highest version is derived
only from active rows. Conversation turns also omit the profile version used to construct provider
context. These behaviors are insufficient once a family edits the profile repeatedly.

## Data Model

The revision table keeps its three public states. Retirement is represented independently with one of
five fixed reasons: `replaced_draft`, `replaced_confirmed`, `discarded_draft`,
`deactivated_confirmed`, or `legacy_superseded`, plus retirement time and the acting member when known.
An active draft or confirmed row has no retirement tuple. A superseded row has a complete retirement
tuple except that a losslessly migrated historical row may have no actor.

Newly superseded confirmed revisions retain their original confirmer and confirmation time. Existing
superseded rows cannot be classified reliably, so migration labels them `legacy_superseded` without
inventing confirmation evidence.

`local_pilot_turns.child_profile_version_used` is nullable. It contains a positive revision number only
when a confirmed profile projection was supplied to an attempted provider generation. Provider success
and provider fallback may carry it; legacy, local safety, and local policy replies never do.

## Lifecycle Semantics

- Both active spouses may discard the current draft.
- Only the authenticated wife/family steward may deactivate the current confirmed profile.
- Draft discard compares the state-wide revision high-water mark. Confirmed-profile deactivation
  compares the exact active confirmed revision, so it remains target-specific when a newer draft also
  exists. Both commands lock existing authority and fail on a stale target.
- An exact retry of an already completed action succeeds without another mutation. A different target
  revision or retirement reason conflicts.
- Retirement does not create a new content revision and never decreases the version high-water mark.
- Saving after all active rows are retired uses `max(all revisions) + 1`; version numbers are never
  reused.
- Deactivation retains encrypted history but removes the confirmed row from context reads begun after
  the successful mutation. An already-running turn keeps the snapshot and provenance it previously read.

The state response includes the newest ten revisions, newest first. Each entry contains the same
four-field profile plus its status, update/confirmation time, and optional retirement metadata. This
is a bounded presentation window, not a deletion policy: older encrypted revisions remain until the
existing household purge removes them. The window is available only through the existing authenticated
household-scoped path.

## Conversation Provenance

Conversation orchestration reads the current confirmed snapshot after active authority succeeds. It
continues to project only nickname, derived month age, interests, and routine notes. If orchestration
attempts the configured provider, persistence receives that snapshot's version together with the
resolved reply. Local-only decisions persist `null` because the profile was not disclosed to a
provider. Replay returns the originally committed value.

The public turn projection always contains `childProfileVersionUsed` as either a positive integer or
`null`; the browser does not infer use from answer wording. A positive value proves that the structured
projection entered the generation-adapter input, not that an external upstream accepted the request.
For pre-migration provider and legacy rows, `null` is unknown rather than proof that no profile was used.
Retained member-private conversation text is a separate context source, so a clean deactivation check
starts a new conversation instead of continuing text that may already repeat child facts.

## HTTP and Web Flow

- `DELETE /pilot/v1/child-profile/draft` accepts exactly `{expectedVersion}`.
- `POST /pilot/v1/child-profile/deactivate` accepts exactly `{expectedVersion}`.
- Both mutations reuse authenticated session, same-origin, CSRF, active-authority, and bounded error
  handling from save/confirm.
- Profile state adds server-derived `canDiscardDraft` and `canDeactivateConfirmed` plus `history`.
- **Prepare profile test** creates only a blank local composer state and pre-fills one fixed ordinary
  parenting question. It never sends or spends provider quota without another explicit click, and the
  eventual send reads the then-current confirmed version rather than pinning the preparation-time view.

## Verification

Tests cover spouse authority, stale versions, lost-response retries, confirmation evidence retention,
monotonic versions, stop-use, RLS, restart reads, legacy backfill, and down-migration refusal when
rollback would lose new evidence. Provider-backed tests capture the exact provider input to prove that
confirmed facts are projected while draft values and birth date are absent. Browser assets cover
history, lifecycle controls, clean test-conversation preparation, and restored per-turn provenance.

The runbook retains a manual live checkpoint for each selected provider because repository tests do not
claim that an external account, model, region, latency, or current upstream behavior was exercised.

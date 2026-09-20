## Purpose

Define the bounded local Alpha workspace in which each authenticated spouse can persist, restore,
continue, evaluate, and delete only their own conversations while every conversation retains truthful
provider/model and answer-source provenance.

## ADDED Requirements

### Requirement: Alpha MUST expose a bounded member-private conversation workspace

The loopback Alpha MUST let an authenticated active spouse list, open, and continue only that member's
private conversations. Conversation summaries MUST be ordered by latest turn, use a bounded title
derived from the first request, and expose only the bound provider/model, turn count, times, last
original reply source, and legacy status. List pages MUST contain at most 20 conversations and detail
pages MUST contain at most 50 chronological turns, with explicit bounded pagination for earlier data.

Conversation bodies, titles, feedback, counts, identifiers, timestamps, and existence MUST NOT be
visible to the other spouse. Server session and current database authority MUST be authoritative; a
browser-supplied household/member coordinate or cursor MUST NOT grant access.

#### Scenario: Member returns after refresh

- **WHEN** an active member's session is recovered and that member has stored workspace conversations
- **THEN** the UI reloads the server-authoritative conversation index, opens the most recently updated
  conversation, and renders its stored turns and provenance

#### Scenario: Member loads earlier data

- **WHEN** a conversation index or detail contains more than one bounded page
- **THEN** the UI loads an earlier page only after an explicit action and preserves newest-first
  conversation ordering and chronological message ordering without an unbounded response

#### Scenario: Spouse requests another member's coordinate

- **WHEN** a member requests a conversation, page cursor, turn, feedback, or deletion coordinate owned
  by the other spouse
- **THEN** the system returns the same non-enumerating result used for an absent or malformed coordinate
  and reveals no content, count, timing, provenance, feedback, or existence signal

### Requirement: A conversation MUST be created with its first complete turn

Selecting **New conversation** MUST create only a transient blank UI state. The server MUST persist a
new independent conversation row only in the same transaction as its first complete accepted turn,
and that turn MUST reference the conversation through a required foreign key. It MUST derive the
conversation coordinate and request coordinate server-side and MUST use the existing principal-bound
idempotency boundary so an exact replay returns the same conversation rather than creating a
duplicate. A failed or rolled-back transaction MUST leave neither row visible.

The legacy isolated-turn API MUST NOT attach its request to an existing workspace conversation.

#### Scenario: Member starts a conversation

- **WHEN** an authenticated active member submits the first valid text from the blank conversation
  state while a configured provider is selected
- **THEN** the system commits exactly one conversation row and one foreign-keyed complete first turn in
  the same transaction and returns the new conversation whose binding and provenance match that
  operation

#### Scenario: First response is lost

- **WHEN** the client retries the exact first request with the same idempotency key after an uncertain
  response
- **THEN** the system returns the same conversation and stored first turn with `replayed=true`, without
  another provider call or duplicate conversation

#### Scenario: First turn fails before persistence

- **WHEN** validation, authority, provider resolution, cancellation, orchestration, or persistence
  prevents the first complete turn from committing
- **THEN** no empty conversation or partial turn becomes visible and the blank state remains retryable

### Requirement: Each workspace conversation MUST keep one provider/model boundary

The first turn MUST snapshot the currently selected, configured, approved provider and exact model as
the immutable binding on the independent conversation row. No runtime operation MUST rewrite that
conversation's provider, model, household, or member. Every continuation MUST resolve and use that same
binding even when the global provider selection changes. Every attached turn MUST reference that
member-owned row through the scoped foreign-key boundary, and any stored provider metadata MUST match
the immutable binding. When a continuation requires model generation, its request MUST include all
eligible prior turns when there are four or fewer and only the four newest eligible turns when there
are more; every included turn MUST belong to the same active member, conversation, provider, and model
and MUST be ordered chronologically.

The provider context MUST NOT include another member, another conversation, another provider/model,
legacy or deleted turns, conversation titles/IDs, feedback, provenance labels, failure categories, or
unbounded history. The existing confirmed child-profile minimization and health-answer-disabled local
safety behavior MUST remain in force.

Conversation binding reads used before continuation MUST be able to lock the member-owned conversation
row. Any narrowly granted database privilege needed only to acquire that lock MUST NOT permit an
actual update to the conversation ID, provider, configuration, model, ownership, visibility, or
timestamps.

#### Scenario: Runtime locks a conversation without mutation authority

- **WHEN** an active member loads the binding or turns for a member-owned conversation
- **THEN** the repository acquires its required row lock, while direct attempts to update either the
  ID or any non-ID conversation column remain rejected

#### Scenario: Administrator changes the selected provider

- **WHEN** a member submits a model-required continuation to a conversation bound to provider/model A
  after the administrator selects provider/model B
- **THEN** the continuation uses A exactly once with at most four eligible A-bound prior turns, while B
  becomes the default only for the first turn of a new workspace conversation

#### Scenario: Bound provider is unavailable

- **WHEN** the exact stored provider/model is no longer configured, approved, or resolvable
- **THEN** the continuation fails before external disclosure and the system does not call the newly
  selected provider or rewrite the conversation binding

#### Scenario: Context candidates cross a boundary

- **WHEN** recent storage contains spouse-private, other-conversation, other-provider, legacy, or
  deleted turns alongside eligible history
- **THEN** none of those ineligible turns enters the provider request and at most the four newest
  eligible prior turns are projected in chronological order

### Requirement: Every new turn MUST retain original reply provenance

Every newly persisted workspace turn MUST retain the immutable conversation provider ID and exact
model through its required conversation relationship, plus its original reply source as one of
`local_safety`, `local_policy`, `provider`, or `provider_fallback`. A provider-fallback turn MUST retain
only its fixed content-free failure category in addition to that provenance. A provider-backed result
MUST NOT be accepted when returned provider/model metadata conflicts with the conversation binding.

`replayed` MUST describe response delivery separately and MUST NOT replace or mutate the stored
original reply source. The UI MUST show the same original source and provider/model after immediate
creation, exact replay, refresh, and restart. Historical turns whose provenance was never stored MUST
be labelled `legacy_unknown`; the system MUST NOT infer it, use it as model context, or allow the
legacy singleton to be continued.

#### Scenario: Provider answer is replayed after restart

- **WHEN** a committed provider-sourced turn is fetched or exactly replayed after process restart
- **THEN** it still reports `replySource=provider`, the original bound provider/model, and a separate
  replay state without another provider call

#### Scenario: Local fallback is restored

- **WHEN** a provider-fallback turn is reloaded
- **THEN** it reports the persisted `provider_fallback` source and fixed failure category without an
  upstream message, body, request ID, credential, or fabricated provider answer

#### Scenario: Existing row lacks historical provenance

- **WHEN** migration encounters a turn created before original source/provider binding was persisted
- **THEN** migration creates one independent unknown legacy conversation, attaches only that turn by
  foreign key, and leaves the singleton readable and deletable but never presented as known provider
  provenance

### Requirement: Turn feedback MUST be fixed, reversible, and member-private

The Web UI MUST offer thumbs up and thumbs down on each non-legacy assistant turn. Thumbs up MUST map
only to `feedback=helpful, reason=null`. Thumbs down MUST map to `feedback=not_helpful` and MAY retain
`reason=null` or exactly one of `incorrect`, `not_relevant`, `unclear`, `too_generic`, `unsafe`, or
`other`. Cleared feedback MUST be represented as `feedback=null, reason=null`. The API MUST reject
every free-text, extra, unknown, or feedback-incompatible reason value.

An authenticated active owner MUST be able to replace or clear one feedback value. Feedback MUST NOT
call a provider, enter model/child context, alter conversation ordering, or be visible to the other
spouse.

#### Scenario: Member rates an answer

- **WHEN** the owning member submits one valid feedback/reason pair for a non-legacy turn
- **THEN** the server stores and returns that exact fixed-code projection and the restored conversation
  shows the same selected feedback

#### Scenario: Member changes or clears feedback

- **WHEN** the owner replaces an existing valid feedback value or explicitly clears it
- **THEN** the server retains at most one current feedback projection for the turn and makes no
  provider call

#### Scenario: Caller submits unsupported feedback

- **WHEN** feedback contains free text, an extra field, an unknown reason, an incompatible pair, or a
  turn not owned by the authenticated member
- **THEN** the system rejects it without mutation, provider disclosure, or target enumeration

### Requirement: Web restoration MUST not cross session or identity boundaries

After session recovery, the Web UI MUST load provider, child-profile, conversation-index, and active-
conversation state from authenticated APIs. It MUST NOT persist conversation request/reply text,
derived titles, feedback, child-profile data, or provider credentials in local storage or session
storage. Logout, expiry, household stop-use, or switching between the fixed husband and wife MUST clear
all private rendered state.

Independent operation state MUST keep unrelated controls usable during list/detail/profile/provider
requests. A response started for an earlier session, identity, or conversation MUST NOT render after
the active state changes. A failed load MUST remain visibly retryable and MUST NOT be represented as an
authoritative empty history.

#### Scenario: Late husband response arrives after wife login

- **WHEN** a conversation or feedback response started in the husband's session completes after the UI
  has logged out and established the wife's session
- **THEN** the UI discards that response and renders no husband conversation, content, metadata, or
  feedback in the wife's state

#### Scenario: Conversation detail load fails

- **WHEN** the index or selected-conversation request times out or returns a retryable failure
- **THEN** the UI shows a bounded retry state, does not claim that history is empty, and does not leave
  the message composer under an unrelated permanent loading lock

### Requirement: Data controls MUST physically remove one private conversation from active storage

Either authenticated active spouse MUST be able to delete one conversation owned by that member after
an explicit UI confirmation. Append and deletion for the same conversation MUST be serialized. A
successful response MUST occur only after the member-owned conversation row has been deleted and its
foreign-key cascade has removed all attached active turn and inline feedback values; the deleted
conversation MUST then be unreadable, absent from lists, and unavailable to later context.

Deletion MUST NOT affect the spouse's conversations, the child profile, provider settings, or another
conversation. If deletion fails or its outcome is uncertain, the UI MUST retain the conversation and
refresh authoritative state rather than claim success. Product copy MUST describe active-database row
deletion accurately and MUST NOT claim storage-media/WAL secure erase, backup deletion, or completed
household purge.

#### Scenario: Owner deletes the active conversation

- **WHEN** the owning member confirms deletion and the database transaction commits
- **THEN** every turn and feedback value in that conversation is absent from active reads and context,
  the list removes it, and the UI opens the next newest conversation or a blank state

#### Scenario: Delete races with append

- **WHEN** append and deletion target the same member-private conversation concurrently
- **THEN** an append already admitted completes before the deletion transaction and its turn is deleted
  by the conversation-row cascade, while an append admitted after deletion fails before provider
  disclosure

#### Scenario: Deletion targets an absent or spouse-owned conversation

- **WHEN** a member submits an absent, malformed, already deleted, or other-member conversation
  coordinate
- **THEN** the system returns one non-enumerating result and does not delete or reveal any other data

#### Scenario: Household stop-use is requested

- **WHEN** the existing authorized household stop-use action commits instead of per-conversation
  deletion
- **THEN** the session ends and normal workspace use stops, while the UI labels the result as stopped
  use pending purge and does not claim that active payload purge has completed

### Requirement: Workspace persistence MUST preserve existing privacy and purge boundaries

Request and reply text MUST remain PAF2-protected before PostgreSQL persistence. Independent
conversation rows and their foreign-keyed turns, including provider/model, original source, fixed
failure, and fixed feedback metadata, MUST remain under member-private FORCE-RLS boundaries. Household
stop-use MUST block list/detail/append/feedback/delete operations, and the existing household physical
purge MUST remove all conversation rows and attached turn rows before reporting active-payload purge
success.

Logs, metrics, public failures, cursors, and browser storage MUST NOT contain request/reply text,
ciphertext, title text, feedback, stable raw member/household/turn/conversation IDs, credentials, or
upstream bodies/identifiers.

#### Scenario: Database is inspected without field keys

- **WHEN** an operator examines conversation and extended turn rows without the field-protection keys
- **THEN** request and reply text are absent from plaintext columns, while only bounded member-private
  conversation binding, provenance, and fixed feedback metadata may remain plaintext

#### Scenario: Household purge completes

- **WHEN** the existing maintenance purge reports successful active-payload removal
- **THEN** no conversation row, attached request/reply turn, provider provenance, reply source, fallback
  category, or feedback value from that household remains in either active table

#### Scenario: Authority stops before a workspace request

- **WHEN** the household is deleting/deleted or the member authority is revoked
- **THEN** list, detail, append, feedback, and per-conversation delete fail closed before decryption or
  provider disclosure

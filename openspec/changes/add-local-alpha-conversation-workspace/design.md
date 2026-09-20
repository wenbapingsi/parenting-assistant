## Context

The current static Alpha page keeps rendered chat messages only in the DOM. The backend can store and
find exact turns and its repository already has a newest-first member-scoped list primitive, but the
public API exposes neither a conversation index nor a restorable conversation. Dynamic provider
composition also deliberately disables persisted turn context because stored turns do not record
which provider/model handled them. Finally, `replySource` exists only in the immediate response and is
replaced by `stored_replay` on retry, so provenance cannot be reconstructed after refresh.

This phase adds the smallest coherent workspace needed for repeated local product testing. It creates
an independent `local_pilot_conversations` table and attaches each turn through a required foreign
key. The conversation row owns the immutable provider/model binding, while feedback remains a bounded
inline turn projection. No empty committed conversation, separate title record, or free-text feedback
payload store is needed.

## Goals / Non-Goals

**Goals:**

- Let either spouse create, revisit, continue, evaluate, and delete only their own conversations.
- Restore useful Web state after a refresh without persisting family text in browser storage.
- Freeze one provider/model per conversation and safely enable a four-turn same-conversation context.
- Preserve truthful reply-source and provider/model provenance across exact replay and restart.
- Collect one small, reversible fixed-code feedback signal per assistant answer.
- Delete one private conversation from the active database without stopping the household.

**Non-Goals:**

- Upload/OCR/ASR, streaming, search, rename, pin, export, sharing, free-text feedback, automatic
  evaluation, or unlimited history
- Provider switching inside a conversation, cross-provider context, automatic fallback to another
  provider, or conversation migration
- Shared household conversations, multiple children/households, production authentication, remote
  administration, or a general Skills platform
- Storage-media secure erase, WAL reclamation proof, backup deletion, or a new household purge system

## Component Boundaries

- `packages/db` owns the independent conversation schema, the foreign-keyed extended turn schema,
  PAF2 reveal/protect operations, fixed provenance and feedback validation, principal-scoped
  list/detail/update/delete transactions, RLS-compatible SQL, immutable binding enforcement, and exact
  migration attestation.
- `packages/local-alpha-core` owns new-versus-existing conversation orchestration, the maximum four-
  turn context projection, original decision-source capture, replay semantics, and the rule that a
  continuation must use the conversation binding.
- `apps/pilot-api` owns exact HTTP schemas, session/CSRF admission, idempotency derivation, public error
  mapping, provider binding resolution, operation serialization, and static Web assets.
- The provider administration boundary owns two narrow operations: snapshot the selected configured
  provider for a first turn, and resolve an existing exact provider/model binding for a continuation.
  It does not expose credentials or an arbitrary provider factory.
- The static Web UI owns only transient rendering and interaction state. PostgreSQL/API responses are
  authoritative for conversation, turn, provenance, and feedback state.
- Existing household stop-use and offline purge remain separate capabilities. This change adds no
  queue, worker, object store, channel, event, or background retention job.

## Message Flow

### First turn and new conversation

1. The user selects **New conversation**. The browser clears its active conversation state but makes
   no API call and creates no database row.
2. On the first send, the API authenticates the session, verifies CSRF and active authority, derives
   the request ID from the idempotency key, and checks for an exact prior result before any provider
   call.
3. The provider boundary snapshots the currently selected configured provider and exact model. That
   immutable binding is used for the whole operation even if provider settings change concurrently.
4. Local safety and orchestration run. A provider-backed result is accepted only when returned
   provider/model metadata matches the snapshot; failure follows the existing one-provider local
   fallback behavior.
5. One repository transaction inserts a server-derived `local_pilot_conversations` row with the
   immutable binding and inserts the complete first `local_pilot_turns` row referencing it, including
   original reply source and optional fixed fallback category. Neither row becomes visible unless both
   writes commit.
6. A retry with the same idempotency key returns the same persisted conversation and original source
   with `replayed=true`; it does not call a provider again or create another conversation.

### Continue and restore a conversation

1. A continuation route loads the member-owned conversation row and its provider/model binding.
   An absent, legacy, deleted, spouse-owned, or malformed coordinate produces one non-enumerating
   response before provider disclosure.
2. The provider boundary resolves only the exact stored binding. A different global selection is
   ignored. If that provider/model is no longer configured and approved, continuation fails with a
   fixed action explaining that the user may reconfigure it or start a new conversation.
3. The repository loads at most the four newest prior turns that have the same household, member,
   conversation, provider, and model. Core reverses that bounded set to chronological order before it
   enters provider context.
4. The resolved turn is persisted with the same binding and its own original source. The conversation
   index orders conversations by the newest turn time; feedback edits do not reorder it.
5. After session recovery, the browser concurrently reloads provider state, child-profile state, and
   the first bounded conversation-index page. It opens the most recently updated conversation and
   then renders its server-returned turns. Older index pages and older detail pages are loaded only by
   an explicit **Load earlier** action.

### Feedback

1. Every non-legacy assistant message exposes thumbs up and thumbs down. Up maps to
   `feedback=helpful` with `reason=null`. Down maps to `feedback=not_helpful` and may retain no reason
   or one of the fixed `incorrect`, `not_relevant`, `unclear`, `too_generic`, `unsafe`, and `other`
   reasons.
2. `PUT` replaces the authenticated member's feedback for that exact turn; `DELETE` clears it. The
   server returns the stored projection and remains authoritative if optimistic UI rendering fails.
3. Feedback performs no provider call and is excluded from prompts, child memory, titles, context,
   logs, and provider administration.

### Conversation deletion and household stop-use

1. The browser asks for explicit confirmation before deleting the active conversation and disables
   append/feedback controls for that conversation while the request is pending.
2. Append and delete operations for one member/conversation are serialized. An append already in
   flight finishes before deletion; deletion then removes the conversation row and cascades every
   attached turn in one transaction. An append queued after deletion fails before provider disclosure.
3. The API returns success only after the conversation row and every attached active turn/feedback
   value are absent. The browser removes it from the index and opens the next newest conversation or a
   blank state.
4. Failure or an uncertain database result keeps the conversation visible and offers refresh/retry;
   it never claims deletion.
5. The existing husband-only household stop-use control remains separately labelled. It ends the
   session and blocks normal use, but is not presented as per-conversation deletion or as physical
   purge completion.

## Data Model

The ordered migration creates `local_pilot_conversations` with these bounded columns:

- a server-derived internal `id`, existing `household_id`, owning `member_id`, and fixed
  `member_private` visibility;
- immutable `provider_id`, `provider_configuration_id`, and `model`: the code-owned binding for every
  turn in a workspace conversation;
- `created_at`; the public last-activity time is derived from the newest attached turn, so feedback
  changes do not reorder the conversation.

The same migration extends `local_pilot_turns` with:

- required `conversation_id` referencing the owning conversation;
- `reply_source`: the original `local_safety`, `local_policy`, `provider`, or `provider_fallback`
  decision source, plus an internal legacy marker mapped to public `legacy_unknown` only for migrated
  or compatibility singleton rows;
- nullable bounded `provider_metadata` for an accepted provider result, whose provider/model values
  must match the immutable conversation binding;
- nullable `provider_failure_code`: one existing content-free fallback category, present only for a
  provider-fallback source;
- nullable `feedback`, `feedback_reason`, and `feedback_at`: one exact fixed-code feedback
  projection, where feedback is `helpful`, `not_helpful`, or `null`.

All new columns are metadata. Request and reply remain in their existing PAF2-protected ciphertext
columns. Conversation titles are derived at authorized read time from a bounded prefix of the first
decrypted request and are never stored separately. Feedback has no free-text value; its fixed enums
may remain plaintext under the same member-private RLS boundary as the turn.

A scoped foreign key from each turn's household, member, and conversation columns to the matching
unique conversation row uses `ON DELETE CASCADE`. It makes cross-member and orphan attachment invalid
at the catalog boundary. FORCE RLS applies to both tables; the turn-insert policy rejects legacy drift
and provider metadata that conflicts with the stored binding. PostgreSQL locking reads require one
`UPDATE` privilege and an applicable update policy, so follow-up migration `0007` grants only
`UPDATE(id)` and adds a self/active-member update policy whose `WITH CHECK (false)` rejects every
actual row mutation. No non-ID update privilege exists, and even ID updates fail, so the runtime cannot
rewrite provider, configuration, model, ownership, visibility, or identity after insertion.
Repository operations lock and validate the conversation row before context selection, turn
insertion, feedback mutation, or deletion.

The first workspace send inserts its conversation and complete first turn in the same transaction, so
no empty conversation can commit through the application. Existing turns are backfilled by creating
one independent internal-legacy conversation per turn and attaching that turn by foreign key. Later
compatibility-route writes do the same transactionally. The application maps the internal marker to
public `legacy_unknown` and does not infer historical facts it never stored. Legacy singletons are
viewable and deletable, but cannot receive feedback, continuations, or enter model context.

Conversation pages are newest-first with a code-owned maximum of 20 summaries per page. Detail pages
contain at most 50 turns and have an explicit earlier-page coordinate. Cursors are opaque,
member-scoped, bounded, and never authorize a read by themselves. Context remains independently
limited to four prior turns regardless of display-page size.

## APIs and Events

The Web workspace adds these authenticated same-origin routes:

- `GET /pilot/v1/private-conversations?cursor=...` returns a page of summaries and nullable next
  cursor. A summary contains `conversationId`, a derived title, provider ID/model, turn count,
  `createdAt`, `updatedAt`, last original reply source, and `legacy`.
- `POST /pilot/v1/private-conversations` accepts exactly `{text}` plus the existing idempotency and
  CSRF headers. It creates the first complete turn and returns conversation detail.
- `GET /pilot/v1/private-conversations/:conversationId?cursor=...` returns the exact binding, a bounded
  chronological turn page, and nullable earlier cursor.
- `POST /pilot/v1/private-conversations/:conversationId/turns` accepts exactly `{text}` plus the
  existing idempotency and CSRF headers and returns the stored turn.
- `DELETE /pilot/v1/private-conversations/:conversationId` has no body, requires CSRF, and returns no
  success until the member-private rows are deleted.
- `PUT /pilot/v1/private-turns/:requestId/feedback` accepts exactly `{feedback, reason}`; `DELETE` on the
  same path clears feedback. Both require CSRF.

Each turn projection contains `requestId`, request, reply, original `replySource`, provider ID/model,
optional fixed provider failure code, created time, and nullable feedback. Mutation responses add a
separate `replayed` delivery flag where relevant. Responses are `no-store`; unknown, cross-member,
deleted, and malformed conversation/turn coordinates share a non-enumerating not-found result.

The existing `POST /pilot/v1/private-turns` and exact GET route remain compatibility APIs. They create
or read isolated singleton turns and never attach to a workspace conversation. The static Alpha Web
UI no longer uses them. There are no new events, queues, background tasks, or outbound calls other
than the one bound generation provider.

## Provider Abstractions

`LocalAlphaProviderAdmin` stops serving as an undifferentiated request-time router for workspace
continuations. A narrow binding resolver produces an immutable object containing the provider ID,
exact model, and generation adapter either from the selected provider for a first turn or from an
existing stored binding. Credentials stay in the vault and are never persisted with a turn or
returned to the browser.

Replacing an API key for the same provider/model may repair an existing conversation. Selecting a
different provider, or configuring the same provider with a different model, does not rewrite the
conversation; exact resolution fails until its binding is available again. There is no adapter
fallback, provider migration, repair call, or disclosure to the globally selected alternative.

Core passes only current normalized text, the confirmed minimal child-profile projection, and up to
four chronological prior request/reply pairs from the same binding. It does not pass conversation
titles, IDs, feedback, source labels, failure categories, spouse data, legacy rows, or another
conversation. Local safety remains before provider disclosure and ordinary health answers stay off.

## Security and Privacy

- All workspace reads require the existing authenticated session and current active authority. All
  mutations additionally require the existing exact same-origin and CSRF boundary.
- The server derives household/member/request coordinates from authenticated state and the existing
  idempotency derivation. A browser-supplied role, member, provider, model, reply source, provenance,
  or feedback timestamp is never trusted.
- FORCE RLS on conversation and turn rows plus the scoped foreign key keep list counts, titles, times,
  bodies, feedback, and existence member-private. Cross-member and malformed coordinates use the same
  public result.
- Request/reply text remains encrypted at rest. Browser code stores no request, reply, child profile,
  feedback, title, or provider credential in local storage or session storage.
- Provider/model/source/fixed-feedback metadata remain purpose-limited and member-private. Turn
  metadata is deleted with its turn, conversation binding metadata is deleted with its conversation,
  and neither enters provider input.
- Logout, expiry, stop-use, or identity switching clears all rendered state. Request-generation
  counters invalidate late list/detail/provider/profile/feedback responses before a new identity can
  render them.
- Per-conversation deletion means committed row removal from the active Alpha database. UI and docs do
  not claim secure filesystem/WAL erasure, backup deletion, or household purge completion.

## Observability

The feature may emit only bounded content-free operation/result categories and latency, such as
conversation list/create/read/append/delete, feedback set/clear, binding unavailable, and pagination
validation failure. Logs and metrics exclude conversation/turn/request IDs, cursors, titles, request
or reply text, ciphertext, feedback, provider bodies, API keys, upstream IDs, household/member IDs,
and stable unkeyed content digests.

The persisted conversation is authoritative for its immutable binding, and the persisted turn is
authoritative for original source/provenance; a log label is not provenance or deletion evidence.
Browser notices distinguish loaded, retryable, deleted-from-active-database, and household-stop-use
states without embedding private content in diagnostics.

## Failure Handling

- A failed, cancelled, timed-out, or invalid first turn leaves no empty conversation row. An exact
  idempotency retry either returns the committed first turn or safely attempts the first creation.
- An exact append replay returns its original conversation, reply, source, provenance, timestamp, and
  feedback without another provider call. Reusing the key with different text or another conversation
  returns a fixed conflict.
- Missing bound credentials/model approval fails before provider disclosure and does not silently use
  the current global selection. Existing history remains readable, feedback-capable, and deletable.
- A list/detail load failure does not render an authoritative empty history. The UI keeps a retry state
  and discards partial or stale responses.
- Feedback failure rolls back optimistic UI state to the last server projection. Invalid
  feedback/reason pairs and extra/free-text fields are rejected before persistence.
- Delete reports success only after commit. On cancellation or uncertain database outcome, the client
  refreshes from the server rather than assuming success; no in-request destructive retry occurs.
- Household stop-use wins over later normal work through the existing authority fence. Conversation
  listing, append, feedback, and per-conversation deletion fail closed after authority stops.

## Deployment and Migration Strategy

`0005_local_pilot_conversations` requires the exact `0001` through `0004` migration prefix.
It locks the affected catalog, creates and backfills `local_pilot_conversations`, adds and backfills the
turn foreign key and metadata columns, installs binding/feedback constraints, scoped cascading foreign
keys, immutable-binding enforcement, indexes, FORCE-RLS policies and narrow grants for both tables,
advances the migration ledger, and is included in startup and offline schema attestation. The existing
household purge is extended to delete conversation rows and their cascading turns; live tests must
prove that both tables contain no household payload or metadata afterward.

Rollout stops the Alpha, applies the offline migration, runs exact attestation, and starts updated code.
Old code is not supported against the advanced exact schema. The down migration may run only while
every conversation is a migrated compatibility singleton and no provenance or feedback would be
lost; it detaches those legacy turns before removing the conversation table and refuses to discard
user-visible workspace data. It is not a deletion mechanism.

`0007_local_pilot_conversation_row_lock_privilege` requires the exact `0001` through `0006` prefix.
It adds only the inert ID-column privilege and deny-all-write policy required for PostgreSQL
`SELECT ... FOR SHARE`; startup, offline inventories, purge-ledger attestation, and downgrade advance
together. Its down migration removes exactly that policy and column privilege.

Before supervised use resumes, automated migration/repository/API/Web state tests must pass and the
configured provider review must cover the newly disclosed four-turn context. A loopback browser smoke
then verifies new conversation, refresh recovery, bound continuation, feedback, deletion, and spouse
isolation. This does not change `productionReady=false`.

## Alternatives and Trade-offs

### Use the first turn as the conversation record

Rejected. Reusing the first turn as both message and conversation identity couples lifecycle and
binding invariants to a mutable child row, makes append/delete races harder to serialize, and obscures
the resource represented by the conversation APIs. A small independent conversation row provides a
stable lock and ownership/binding boundary while the same transaction still prevents empty committed
conversations.

### Add a separate feedback table

Deferred. A separate evaluation resource would better support multiple raters, history, moderation,
or richer analytics, but adds joins, policies, and purge paths before those features are needed. One
fixed reversible feedback projection remains inline with its member-private turn for this Alpha.

### Continue using one global recent-turn list

Rejected. It can mix unrelated topics and becomes unsafe once the administrator switches providers.
Conversation and binding predicates are required before persisted history is disclosed.

### Make provider changes affect an active conversation

Rejected. Silent vendor switching would disclose earlier provider-generated family context to another
vendor and make answer comparison/provenance ambiguous. A new provider starts a new conversation.

### Keep `stored_replay` as a reply source

Rejected. Replay describes delivery, not how the answer was produced. Persisting and returning the
original source separately makes refresh and retries truthful.

### Store a conversation title or free-text feedback

Deferred. A first-request-derived title avoids another editable private field. Fixed feedback codes
are sufficient for the first usefulness loop and cannot become an accidental second family-text
channel.

### Keep clear-view as the only data control

Rejected. Removing DOM nodes is neither recovery nor deletion. New conversation is explicitly
non-destructive; delete conversation commits member-private row removal; household stop-use remains a
third, separately labelled operation.

## Open Questions

None for this phase. Expanding retention, evaluation, provider migration, or conversation management
requires a later OpenSpec change.

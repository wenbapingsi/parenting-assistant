## Why

The local real-text Alpha can now authenticate both spouses, configure a real model provider, save a
confirmed child profile, and complete one private text turn. The browser still treats chat as a
temporary page view: refreshing loses the visible exchange, there is no conversation list, provider
selection is not attached to a durable thread, and a tester cannot record whether an answer was
useful or delete only one private conversation.

That makes repeated testing with real child context difficult to compare and easy to misunderstand.
The next product-learning milestone is therefore a small, durable conversation workspace rather than
another infrastructure or safety expansion.

## What Changes

- Add a member-private Web conversation list, a blank new-conversation state, bounded conversation
  detail, and server-authoritative restoration after refresh or session recovery.
- Create no empty conversation record. The first accepted turn creates an independent conversation row
  and its first foreign-keyed turn in one transaction, and an idempotent replay returns that same
  conversation.
- Bind each new conversation to the configured provider and exact model selected for its first turn.
  Later turns keep that binding and may send at most four prior turns from only that conversation to
  only that provider.
- Persist the original reply source and bounded provider/model provenance with every new turn. A
  delivery replay remains a separate flag and never rewrites the original source as `stored_replay`.
- Add per-answer thumbs-up/thumbs-down feedback with code-owned reason values and no free-text field.
- Add a member-controlled physical deletion action for one private conversation, removing its
  conversation row and cascading all attached turn and feedback values before reporting success.
- Replace the browser's ambiguous clear-view action with explicit new-conversation and delete-current-
  conversation controls, while keeping existing household stop-use behavior distinct.

## Capabilities

### New Capabilities

- `local-alpha-conversation-workspace`: A bounded, refresh-restorable, member-private conversation
  workspace with fixed provider/model provenance, answer feedback, and per-conversation deletion.

### Modified Capabilities

- `local-real-text-alpha`: The Web Alpha moves from isolated page-local turns to durable private
  conversations and may disclose a bounded same-conversation history to the bound provider.
- `local-alpha-provider-admin`: Within the new workspace, the selected provider becomes the default
  only for the first turn of a new conversation; changing the selection does not change an existing
  conversation.

## Non-goals

- File upload, PDF/Word parsing, image input, camera capture, OCR, ASR, or other multimodal ingestion
- Streaming responses or partial-turn persistence
- Conversation search, rename, custom title, pinning, archive, export, sharing, multi-select, or
  individual-message deletion
- Free-text feedback, automatic evaluation, model comparison, analytics dashboards, or provider-side
  feedback submission
- Cross-conversation, cross-member, or cross-provider context; automatic fallback to another
  provider or migration of a conversation to another provider
- Unlimited history, shared family chat, multiple households, remote access, production deployment,
  or a general-purpose Skills runtime

## Dependencies

- The existing loopback HTTPS session, quick/proof login, CSRF boundary, active-authority checks, and
  separate husband/wife principals
- The exact local PostgreSQL migration ledger, FORCE-RLS member-private conversation and turn rows,
  PAF2 field protection, and household stop-use/purge paths
- The fixed local provider catalog, private credential vault, explicit provider selection, and one-
  request/one-provider failure behavior
- The confirmed-only child-profile projection and health-answer-disabled conversation orchestration

## Rollout Assumptions

- This remains an attended, single-machine, one-household Alpha with `productionReady=false`.
- The existing provider approvals used for testing cover the current request, confirmed child facts,
  response, and the newly enabled bounded same-provider conversation context.
- The Web UI switches to the new conversation routes. Existing exact private-turn routes remain a
  compatibility path and never append a turn to a workspace conversation.
- Existing stored turns cannot be assigned truthful historical provider/source provenance. Migration
  creates one independent legacy conversation for each existing turn, marks the singleton unknown,
  and keeps it deletable and read-only while excluding it from model context.
- Automated tests continue to use synthetic fixtures. Real family text is used only through the
  already enabled supervised local Alpha.

## Breaking-change Impact

- The exact database contract gains one ordered migration, a member-private
  `local_pilot_conversations` table, a foreign key from `local_pilot_turns`, additional turn metadata,
  constraints, indexes, RLS policies, immutable binding enforcement, and narrow runtime grants;
  startup attestation and the offline migration inventory must advance together.
- Turn repository and conversation orchestration ports gain conversation, provider binding,
  provenance, feedback, list, and delete operations. All compositions and test doubles must bind the
  expanded contract explicitly.
- Provider selection semantics change only for the new workspace: it affects the next new
  conversation, not the next turn in an already bound conversation. The legacy private-turn route
  retains its isolated-turn behavior.
- Replayed Web responses return the persisted original reply source plus `replayed=true`; clients
  that treated `stored_replay` as the source must adopt the separate fields.

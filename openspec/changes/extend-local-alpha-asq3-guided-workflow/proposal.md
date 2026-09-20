## Why

The local Alpha now stores reviewed ASQ-3 reports and can run persistent real-model conversations,
but the two workflows are disconnected. A tester cannot revise a draft after noticing a transcription
error, replace its source, preview the retained source beside the form, ask the model about one exact
confirmed report, or use an OCR adapter to reduce manual transcription.

These gaps should be closed as one small reviewed workflow. OCR must remain an optional source-reading
aid rather than a new authority: adapter capabilities differ, confidence values do not prove
correctness, and no extracted value may become a report or confirmed family fact without explicit
human review.

## What Changes

- Let either active spouse edit an existing ASQ-3 draft with optimistic versioning and optionally
  replace its retained source atomically. Confirmed and retired reports remain immutable.
- Add an authenticated inline preview for the retained or newly selected PDF, JPEG, or PNG without
  writing source bytes to browser storage or sending them to any provider.
- Add provider-neutral OCR with provider ID `local` as the test default and optional `aliyun` cloud
  selection. JPEG/PNG work in both modes; local mode may transiently render a bounded PDF, while the
  current Aliyun cloud adapter remains image-only and never receives PDF bytes or rendered PDF pages.
- Convert validated OCR output into bounded field suggestions with source locations and optional
  confidence. Unknown, conflicting, absent-confidence, or low-confidence values remain visibly
  unresolved.
- Require the user to review every ASQ-3 field against the source before a create or draft update.
  OCR never saves, replaces, confirms, or deactivates a report automatically.
- Let a member choose at most one active confirmed ASQ-3 report when sending the first turn of a new
  private conversation. Persist the exact report coordinate and generation-path provenance inside the
  encrypted first-turn/turn request envelopes; the exact local Alpha conversation service treats the
  first turn as the application-level binding and never switches reports silently on later turns.
- Send only the selected report's interval, assessment date, and five reviewed score/zone pairs to
  the already bound generation provider. Do not send source bytes, file name, OCR text, coordinates,
  confidence, draft data, or notes.

## Capabilities

### New Capabilities

- `local-alpha-asq3-guided-workflow`: Reviewed ASQ-3 draft maintenance, local inline preview,
  provider-neutral OCR suggestions, and one-report real-model conversation provenance.

### Modified Capabilities

- `local-alpha-asq3-reports`: Drafts become editable and source-replaceable while confirmed report
  immutability and wife-only confirmation remain unchanged.
- `local-alpha-conversation-workspace`: A new conversation may have one application-enforced confirmed
  ASQ-3 context binding and per-turn evidence of whether the generation-provider branch was used.
- `local-real-text-alpha`: The Web UI gains source preview, OCR assistance, draft editing, and an
  ASQ-3 report selector for a new conversation.

## Non-goals

- Direct cloud OCR of PDF bytes, disclosure of rendered PDF pages, embedded PDF text extraction, DOCX
  support, batch upload, camera capture, handwriting guarantees, or a general document pipeline
- Automatic ASQ-3 scoring, cutoff lookup, zone inference, diagnosis, clinical interpretation, or
  storing questionnaire item text
- Automatic save, automatic confirmation, OCR-triggered lifecycle changes, or replacing an existing
  confirmed report
- More than one ASQ-3 report per conversation, switching reports inside a conversation, comparing
  multiple reports in one prompt, or feeding the complete report history to a model
- A new generation provider, provider fallback, report sharing, remote access, or production launch

## Dependencies

- The existing encrypted ASQ-3 repository, 256-report household cap, draft/confirmed/superseded
  lifecycle, wife-only confirmation/deactivation, source download, FORCE RLS, and purge boundary
- The private conversation workspace's provider/model binding, encrypted versioned turn envelopes,
  first-turn/turn persistence, and member-private deletion
- A provider-neutral OCR port, a local adapter with bounded PDF page rendering, and the existing
  Aliyun `RecognizeGeneral` image adapter, with bounded output schemas and independent cloud
  family-sensitive-data approval
- Existing same-origin session, CSRF, quick/proof login, local provider vault, and supervised local
  Alpha operating boundary

## Rollout Assumptions

- `local` is the default OCR mode and requires no cloud credential or approval. Missing local
  dependencies produce an unavailable result and manual fallback, never automatic cloud fallback.
- `aliyun` remains optional until its region, retention, processing, cost, quality, owner, and review
  gates are approved. JPEG/PNG may use it explicitly; PDF remains local-only or manual.
- Existing drafts and confirmed reports remain readable after migration. Existing conversations have
  no ASQ-3 binding and must not be backfilled or inferred.
- In this local Alpha, report binding is enforced by the composed API/core path and recovered from the
  encrypted first turn. It is not represented by a conversation/report foreign key or database-level
  immutable-binding constraint.
- A turn marked as having used ASQ-3 context records that the application selected the generation
  provider branch with that context. It does not prove network transmission or upstream receipt.
- Report/household authority is rechecked before generation, but no transaction remains open across
  an external provider call. A concurrent deactivation or stop-use after that preflight is not covered
  by a production-grade transactional fence in this change.
- This remains an attended one-machine Alpha with `productionReady=false`.

## Breaking-change Impact

- The exact local database contract gains one ordered migration after `0008`. It permits guarded
  draft payload/source updates, updates the ASQ-3 transition trigger and runtime policy/grants, and
  advances the purge migration ledger. It does not add conversation/report columns or foreign keys.
  Migration inventory, attestation, bootstrap, upgrade, offline evidence, and PostgreSQL live coverage
  advance together.
- ASQ-3 repository/API contracts gain exact draft-update and source-preview operations. Conversation
  creation gains an optional report coordinate, and the existing encrypted turn envelope gains a v2
  report coordinate plus generation-path flag. Legacy v1 envelopes remain readable and unbound.
- OCR mode/cloud administration is separate from generation-provider selection. Generation
  credentials or approval cannot implicitly enable cloud OCR.

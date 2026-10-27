## Context

`#/lab` already separates fixed local readiness from daily family-record maintenance. Conversation
turns already keep encrypted, member-private provenance needed to explain a saved answer, while the
browser already knows the lifecycle of operations it initiates. A second durable trace database
would duplicate sensitive state, create new retention/deletion obligations and encourage capture of
provider bodies. The first quality-lab slice therefore uses two deliberately narrow sources:

1. a current, read-only server snapshot and exact conversation-run projection; and
2. bounded in-memory records for supported operations observed by the current page.

The slice is a diagnostic aid for a supervised local Alpha. It is not production observability and
does not alter the authority of profile, report, journal, resource, knowledge or conversation
repositories.

## Decisions

### Component boundaries

- A `local-quality-diagnostics` application module projects fixed-loopback readiness, current
  provider selections and existing conversation provenance. It has no mutation or business-operation
  transport. Its only active dependency calls are credential-free GET readiness probes to the fixed
  AnythingLLM `/api/ping` and Docling `/ready` endpoints.
- Authenticated GET routes expose a versioned strict response. They reuse the active local Alpha
  member and repository authorization rather than accepting a household/member selector.
- The Web lab owns its ephemeral run list, selection and rendering. It clears that state on reload,
  logout, session loss and account switch.
- Source-domain forms remain the only place where a user can apply, confirm, save, publish, archive
  or delete data.

### Message flow

For the current snapshot, the Web requests a fixed diagnostics endpoint. The server performs the two
bounded loopback readiness probes and reads already approved configuration projections, removes
endpoints and secrets, and returns the response version and check time. Probe bodies are validated
only for readiness and are not retained or returned. The knowledge projection identifies its
`connectionScope` as `fixed_loopback` and its `downstreamDisclosure` as `not_observed`: reaching the
local AnythingLLM connector cannot reveal whether its configured embedding or LLM provider receives
content. Each entry to `#/lab` requests a fresh snapshot and displays its `checkedAt`; that automatic
path does not also call the legacy runtime-status endpoint. The separate legacy component refresh
remains an explicit operator action and records its own page operation.

For one saved conversation, the Web or operator supplies the exact request coordinate already
associated with that member's turn. The route resolves it under the current member, reads existing
encrypted provenance, maps allowed metadata into a strict diagnostic projection and returns 404 for
malformed, absent or unauthorized coordinates. It does not fall back to another member or a similar
turn.

For a supported page operation, the Web creates one ephemeral entry at start, records only facts
known to that operation, and closes it with success, empty, cancelled, timeout or error. UI-C1's
supported page operations are the quality snapshot, explicit legacy runtime refresh, generation
provider connection test and knowledge retrieval preview; exact saved-conversation inspection is a
separate read-only projection. Document/OCR preview, resource-photo recognition and catalog lookup
are not instrumented in this slice, so their source-domain page remains authoritative. Selecting an
entry opens a read-only detail view. The page retains at most the newest 30 entries. Missing provider,
model, schema, version, duration or stage is shown as unavailable; the browser never guesses it from
labels or previous runs.

### Data model and API

The diagnostic API is a projection, not a new persistence model.

- `GET /pilot/v1/admin/quality-diagnostics/snapshot` returns a response schema version, check time,
  fixed Alpha/AnythingLLM/Docling readiness, selected generation provider/model, selected document
  parser and whether the knowledge engine is configured. Generation and knowledge use
  `configured|not_configured`; neither value is runtime readiness. The knowledge projection is limited
  to its approved engine identifier, configured state, `connectionScope=fixed_loopback` and
  `downstreamDisclosure=not_observed`. It does not return credentials, endpoint, Workspace/target
  coordinates, container metadata or upstream bodies. The two optional-component readiness values
  may come only from bounded credential-free GET probes to their fixed loopback health paths.
- `GET /pilot/v1/admin/quality-diagnostics/runs/:requestId` returns one member-private conversation
  diagnostic when it exists. The allowed projection includes the diagnostic schema version,
  operation kind, outcome/reply source, bounded provider failure/error stage,
  `generation.providerPath`, provider/model from the conversation's immutable binding,
  `externalProviderSelected`, and stored model-call latency/unit counts. Provider metadata supplies
  only `modelVersion` and those metrics; it is not the authority for provider/model identity and
  `modelVersion` is not presented as an adapter version. Context output is limited to category status,
  bounded counts and exact local version/coordinate metadata. `privacy.remoteReceiptProven` remains
  false because path selection is not a delivery receipt.
- The run projection excludes the question, answer, conversation history, child nickname, resource
  labels, notes, report fields, filenames, OCR/RawDocument evidence, RAG query/chunks, citations,
  provider raw output, credentials and upstream/correlation identifiers.
- The exact local request coordinate supplied for member-private lookup may be echoed only for
  response binding and strict client validation. It is not an upstream correlation identifier and
  the Web must not display or persist it outside current page memory.
- Web-only entries use an internal versioned shape with operation kind, started/finished time,
  duration, provider/model/schema/version if known, external-disclosure flag and destination class,
  bounded data-scope categories, outcome, HTTP class and error stage. They are not written to local
  storage, IndexedDB, the database, logs or knowledge engine.

Both responses state their provenance explicitly. The snapshot reports
`privacy.sourceRecord=none`; a run detail reports `privacy.sourceRecord=existing_encrypted_turn`.
Both report `privacy.diagnosticProjectionStored=false`. This means the diagnostic projection is not
persisted; it does not mean the encrypted source turn is ephemeral. Knowledge context was not
persisted in that existing turn envelope, so run detail reports it as not recorded and does not
perform retrieval to reconstruct it.

The exact response fields may evolve under a new schema version. A client must reject an unsupported
version or invalid closed value and show diagnostics as unavailable, never reinterpret it as a
successful empty run.

The diagnostic response `schemaVersion` versions only this projection contract. It is not the
generation prompt/output contract or a Business Schema version. If the observed turn did not
persist the real generation contract/version, the lab must say “not recorded”; it must not fill that
slot with its own response version. Likewise, `provider` or `provider_fallback` means the execution
entered a provider path, not that the remote service demonstrably received the request.

The snapshot separates parser `availability` from observed `runtimeReadiness`. The exact tuples are:

- `local_pipeline`: `availability=available`, `runtimeReadiness=not_applicable`;
- `docling_local`: `availability=available`, while `runtimeReadiness=ready|unavailable` comes from
  this snapshot's fixed loopback Docling probe;
- `qwen_ocr`: configuration determines `availability=available|unavailable`, while
  `runtimeReadiness=not_observed` because the quality snapshot does not call the cloud parser.

None of these fields is a document parse or quality result.

### Provider abstractions

The quality lab does not become a provider abstraction. It reads code-owned configuration and
stored provenance only. It must not instantiate an adapter, run a connection test, repeat retrieval
or invoke OCR merely to fill a missing diagnostic field. The fixed loopback health probes are the
only exception and cannot carry a document, query, credential or arbitrary URL. Provider/model
values describe the observed or currently selected configuration; they do not prove that an
upstream received a request. For a saved conversation run, provider/model come from the
conversation's immutable binding. Optional provider metadata can add `modelVersion` and measured
latency/unit counts only after it agrees with that binding. `local_policy` and `local_safety` mean
`providerPath=skipped` and `externalProviderSelected=false`: the conversation may still expose its
bound provider/model, but this turn did not enter the provider path.

AnythingLLM is an opaque local connector at this boundary. Its saved configured state and separate
fixed-loopback readiness prove neither disclosure nor non-disclosure by a downstream embedding or
LLM provider. The
snapshot therefore returns `downstreamDisclosure=not_observed` and must not expose or derive a
knowledge `sourceLeavesDevice=false` assertion.

Document diagnostics must also keep two disclosure events separate: a `local_pipeline` may process
the original file with local OCR/Docling, while a later semantic matcher may receive only bounded
evidence after a separate per-use consent. The lab must not collapse the second event into “local”
or imply that selecting a local parser authorized semantic evidence disclosure. Snapshot
`rawSourceLeavesDevice` describes only the original parser input, while
`semanticAnalysisRequiresSeparateConsent=true` preserves the second boundary.

### Security and privacy

- Both endpoints require an authenticated, active local Alpha member. Conversation inspection is
  additionally member-private and exact-coordinate only.
- GET is read-only and does not require a CSRF token; no diagnostic POST/PUT/DELETE route is added.
- A malformed, unknown, other-member or other-household request coordinate returns the same 404
  shape so the route is not an enumeration oracle.
- Responses contain no credential, provider body, family text or document content. Existing
  encrypted turn storage and its deletion/purge behavior remain unchanged.
- The browser clears its ephemeral records on every authority change and must fence stale responses
  by the same session/account generation used elsewhere in the Alpha.
- UI labels may explain whether an operation could disclose data and the destination class; they
  must not claim actual upstream delivery unless stored evidence supports that claim.

### Observability and failure handling

Diagnostics describe failure without reproducing sensitive payloads. The closed error stages are
product-oriented, such as configuration, client preparation, HTTP, provider, parsing, context
selection, retrieval, response contract and presentation. Unknown stages remain `unknown`.

The inspector labels persisted generation latency as model-call duration. Durations captured by the
browser for snapshot, explicit runtime refresh, synthetic connection tests or retrieval previews are
page-operation durations. Neither is relabelled as end-to-end provider delivery time.

Readiness failure, a missing legacy field, unsupported response version or unavailable turn
provenance appears as an explicit unavailable/partial state. Previously displayed records are not
silently relabelled as successful. Cancelling inspection changes no business operation. Diagnostic
route access is not itself recorded as a family event or provider run.

### Deployment and migration

No database or secret-bundle migration is required. The new GET routes and Web surface ship inside
the existing loopback Alpha. Rollback removes the projection and UI while leaving turns and every
source-domain record untouched. `productionReady=false` remains unchanged.

The existing no-build Web remains a single reviewed static script. UI-C1 raises its fail-closed
script ceiling from 832 KiB to 896 KiB; an asset contract asserts both the ceiling and less than
64 KiB unused headroom so this is an explicit narrow allowance, not authorization for unbounded
bundling. A future framework/package split remains a separate architecture decision.

## Attended real-data matrix

The Alpha.2 attended matrix is a post-release acceptance campaign, not a completion gate or evidence for
the UI-C1 engineering prerelease and not seeded product data. It covers:

- one ASQ-3 report, one health-exam report and one unrelated document that remains unknown;
- one managed public knowledge version through publish, retrieve, sync check, rebuild, withdraw and
  failed-cleanup retry using a disposable test source;
- toy/book photo anchors, explicit catalog lookup, manual candidate confirmation, play/reading
  events and subsequent conversation reads;
- husband/wife switching, deep-link refresh, review-inbox recovery and full local-stack restart;
- normal model output, invalid structured output, timeout/unavailable behavior and eligible local
  fallback.

Each row records only scenario ID, build/commit, local date, anonymized fixture class, selected
provider/model/schema versions, pass/fail, duration band, failure stage and a non-sensitive note.
Screenshots or issue attachments must be reviewed before sharing and must not contain family text or
credentials. Automated checks cannot mark an attended row complete.

## Phased follow-up

### Phase UI-C2: browser E2E

Use synthetic fixtures to drive the actual browser through login, account switching, deep-link
refresh, form save, timeout recovery, conversation, review inbox and stale-response fencing. Current
cancellation, stale-response and zero-write Web evidence consists of static script/contract tests,
not this real-browser proof. Tooling selection and fixture isolation need a separate implementation
review. This change records tasks but does not claim this phase is implemented.

### Phase UI-C3: versioned quality evaluation

Create a non-personal, licensed/versioned fixture set and reproducible metrics for document
classification, field-prefill accuracy, evidence coverage, retrieval hit quality and model
structured-output failures. Thresholds must be established from evidence rather than invented for
this change. This phase is also not implemented here.

## Alternatives considered

### Persist every diagnostic event

Rejected for the first slice. It would improve cross-restart history but create a second sensitive
system of record, retention/erasure semantics and migrations before the value of the trace shape is
known.

### Expose raw prompts, OCR text and retrieval chunks

Rejected. It would make debugging convenient at the cost of duplicating the most sensitive content
and weakening source-domain access boundaries. Operators can inspect original records in their
authorized modules.

### Re-run providers from the inspector

Rejected. A read-only diagnostic action must not create cost, disclosure or a result that differs
from the observed run. Explicit tests remain separate actions with their own consent and lifecycle.

### Treat readiness as quality acceptance

Rejected. A reachable dependency says nothing about real document extraction, retrieval relevance
or model contract compliance; those require the attended matrix and later evaluation set.

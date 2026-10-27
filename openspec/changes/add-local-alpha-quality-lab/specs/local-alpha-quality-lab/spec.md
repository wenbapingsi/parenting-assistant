## ADDED Requirements

### Requirement: Quality diagnostics MUST remain read-only and separate from formal records

The quality lab MUST expose diagnostics only through authenticated read operations. Except for the
snapshot's fixed credential-free loopback readiness probes, it MUST NOT call a provider or replay an
operation. It MUST NOT modify configuration or mutate a formal record.

#### Scenario: Operator inspects an observed failure

- **WHEN** an authenticated member opens a supported single-run detail
- **THEN** the system reads only existing diagnostic/configuration projections
- **AND** performs no readiness probe, business provider operation, source-domain or external
  mutation

#### Scenario: Diagnostic information is unavailable

- **WHEN** a legacy or unsupported run lacks a requested field
- **THEN** the lab reports that field as unavailable or unknown
- **AND** does not invoke generation, OCR/parsing, retrieval or catalog lookup to infer it

### Requirement: Single-run records MUST be bounded, versioned and truthful

Each supported run record MUST identify its schema version and operation kind. It MUST report only
known provider, model, business schema/version, external-disclosure class, bounded data-scope
categories, outcome, duration and error stage. A missing value MUST NOT be represented as success,
zero, local-only or no disclosure. The browser MUST retain no more than the newest 30 entries.

#### Scenario: A supported page operation finishes

- **WHEN** the current page observes the operation from start through a terminal state
- **THEN** it closes one ephemeral run with the measured duration and known bounded metadata
- **AND** the operator can select that run without changing the operation result

#### Scenario: A source-domain operation is not instrumented in UI-C1

- **WHEN** the operator runs document/OCR preview, resource-photo recognition or catalog lookup
- **THEN** that source-domain page remains the authoritative current status
- **AND** the lab does not invent a terminal record or imply that an absent record means success

#### Scenario: The lab records different duration sources

- **WHEN** a browser-observed operation and a saved generation run both expose duration
- **THEN** the browser operation is labelled as page-operation duration
- **AND** persisted generation latency is labelled as model-call duration
- **AND** neither value is presented as proof of upstream delivery

#### Scenario: A response schema is unsupported

- **WHEN** the client receives an unknown schema version or invalid closed value
- **THEN** it rejects the diagnostic payload and shows diagnostics as unavailable
- **AND** does not reinterpret it as an empty successful run

### Requirement: Diagnostic versions MUST NOT substitute for observed contract versions

The diagnostic response schema version MUST identify only the diagnostic projection. It MUST NOT
be presented as the observed generation contract or Business Schema version. An unpersisted
generation or business contract/version MUST be shown as not recorded.

#### Scenario: Generation contract version was not persisted

- **WHEN** an inspected turn has a diagnostic response version but no stored generation contract
- **THEN** the lab shows the generation contract/version as not recorded
- **AND** does not copy the diagnostic response version into that field

### Requirement: Conversation inspection MUST enforce exact member-private lookup

Conversation-run inspection MUST resolve one exact existing request coordinate under the active
session member. Malformed, absent, other-member and other-household coordinates MUST return the same
not-found response. The route MUST NOT search by message text, time, display label or similar turn.

#### Scenario: Member inspects an owned turn

- **WHEN** the active member supplies the exact request coordinate of their saved turn
- **THEN** the service may return its allowed diagnostic projection
- **AND** does not expose another member's private turns

#### Scenario: Coordinate is invalid or unauthorized

- **WHEN** the coordinate is malformed, unknown, or belongs to another principal
- **THEN** the service returns the fixed not-found response
- **AND** reveals no distinction that can be used for enumeration

### Requirement: Context inspection MUST minimize family and provider data

The context inspector MUST limit output to context category, selection status, bounded counts and
necessary local version/coordinate metadata. It MUST NOT return questions, answers, conversation
history, child names, record/resource labels, notes, report values, filenames, document/OCR text,
RawDocument evidence, retrieval queries/chunks, provider raw output, credentials, endpoints or
upstream/correlation identifiers.

#### Scenario: Conversation used child and resource context

- **WHEN** stored provenance says bounded profile, report, journal or resource context was selected
- **THEN** the inspector reports only the category status, count and permitted version coordinates
- **AND** the operator must use the authorized source module to inspect content

#### Scenario: Forbidden data exists in the source turn

- **WHEN** the underlying encrypted turn contains question, answer or display snapshots
- **THEN** the diagnostic mapper omits those values from its response
- **AND** no browser run record persists them

#### Scenario: Knowledge context was not stored on the turn

- **WHEN** the existing encrypted turn envelope has no persisted knowledge trace
- **THEN** run detail reports knowledge context as not recorded
- **AND** does not retrieve knowledge or infer a source count from the saved answer

#### Scenario: Context status and bounded values disagree

- **WHEN** a versioned or counted context carries a status/value tuple that contradicts the response
  contract
- **THEN** the client rejects the diagnostic payload instead of coercing missing values to zero
- **AND** `retrieved` requires its bounded version/count and use flag while `not_recorded` requires
  those values to remain null

### Requirement: Exact local request coordinates MUST remain undisplayed and ephemeral

The exact local request coordinate MAY be echoed only to bind a response to the requested turn. The
Web MUST NOT display it or persist it outside current page memory.

#### Scenario: Run detail response echoes the lookup coordinate

- **WHEN** the server returns the exact local request coordinate supplied by the current member
- **THEN** the client uses it only to reject a mismatched response
- **AND** excludes it from visible facts and durable browser storage

### Requirement: Provider-path and document-disclosure diagnostics MUST remain truthful

`provider` and `provider_fallback` MUST mean only that execution entered a provider path; neither
state may claim that the remote service received the request. A document `local_pipeline` MUST keep
local original-file OCR separate from later semantic-model disclosure under separate per-use
consent.

#### Scenario: Local parser configuration preserves a separate future semantic-consent boundary

- **WHEN** the snapshot reports a selected local OCR/Docling parser
- **THEN** `rawSourceLeavesDevice=false` describes only how that parser would handle the original input
- **AND** `semanticAnalysisRequiresSeparateConsent=true` states that any later semantic-evidence
  disclosure would require another per-use consent
- **AND** the snapshot does not claim that parsing or semantic disclosure happened in an observed run

#### Scenario: Provider path exists without a delivery receipt

- **WHEN** `generation.providerPath` or `externalProviderSelected` shows a provider path
- **THEN** it is presented only as selected/entered execution metadata
- **AND** `privacy.remoteReceiptProven` remains false

#### Scenario: Provider identity survives a failed call without provider metadata

- **WHEN** a non-legacy conversation has an immutable provider/model binding but its failed turn has
  no provider metadata
- **THEN** run detail reports provider/model from that immutable conversation binding
- **AND** does not infer `modelVersion`, latency or unit counts

#### Scenario: Provider metadata enriches but does not replace the binding

- **WHEN** stored provider metadata agrees with the immutable conversation provider/model
- **THEN** it may supply `modelVersion`, latency and unit counts
- **AND** `modelVersion` is presented as the model version, not an adapter version

#### Scenario: A local policy or safety reply skips generation

- **WHEN** reply source is `local_policy` or `local_safety`
- **THEN** run detail reports `providerPath=skipped` and `externalProviderSelected=false`
- **AND** any displayed provider/model identifies only the conversation binding, not a provider call

#### Scenario: Reply source and provider-path tuple is validated as one unit

- **WHEN** the client or server validates a run-detail payload
- **THEN** `provider` maps to `completed/true`, `provider_fallback` maps to `failed/true`,
  `local_policy|local_safety` maps to `skipped/false`, and legacy maps to `unknown/null`
- **AND** any contradictory tuple is rejected instead of rendered as partial success

### Requirement: Projection persistence MUST be distinct from its source record

Snapshot privacy MUST identify `sourceRecord=none`; run-detail privacy MUST identify
`sourceRecord=existing_encrypted_turn`. Both MUST identify `diagnosticProjectionStored=false`. The
lab MUST NOT describe the persisted encrypted source turn as ephemeral merely because its projection
is not stored.

#### Scenario: Member inspects a persisted turn

- **WHEN** the server maps an existing encrypted turn into a run detail
- **THEN** the response identifies that source record and its non-persisted diagnostic projection
- **AND** the browser does not create another durable trace

### Requirement: Browser diagnostic history MUST be ephemeral and authority-scoped

Web-only run records MUST remain in bounded page memory. They MUST NOT be written to browser durable
storage, the product database, application logs or a knowledge engine. Reload, logout, session loss
or account switch MUST clear the list, selection and pending diagnostic requests; stale responses
MUST NOT repopulate the new authority's lab.

#### Scenario: Operator switches from husband to wife

- **WHEN** account switching changes the active session authority
- **THEN** the previous run list and selected detail are cleared before the new session renders
- **AND** any late response from the previous authority is ignored

### Requirement: Current configuration snapshot MUST redact connection details

The quality snapshot MUST use a strict versioned response and MAY report fixed local dependency
readiness, selected generation provider/model configuration, selected document parser and
knowledge-engine configured state. Configuration state MUST remain distinct from runtime readiness.
It MUST NOT return API keys, credentials, arbitrary endpoints, Workspace/target
coordinates, container metadata or upstream response bodies.

#### Scenario: Configured provider and knowledge engine are available

- **WHEN** an authenticated active member opens the quality lab
- **THEN** the snapshot reports only the approved selected identifiers and separates configured state
  from observed runtime readiness
- **AND** withholds connection details and secret material

#### Scenario: Snapshot service and generation tuples are validated atomically

- **WHEN** the client validates a quality snapshot
- **THEN** it accepts exactly one non-optional ready Alpha service plus optional AnythingLLM and
  Docling services
- **AND** generation `configured` requires non-null provider/model and external disclosure true
- **AND** generation `not_configured` requires null provider/model and external disclosure false
- **AND** knowledge `configured|not_configured` describes saved configuration only, while the fixed
  AnythingLLM service entry describes observed loopback readiness
- **AND** any contradictory or duplicate tuple is rejected rather than partially rendered

#### Scenario: Parser selection and runtime readiness differ

- **WHEN** a configured parser depends on a fixed local runtime that is unavailable
- **THEN** the snapshot keeps parser availability distinct from runtime readiness
- **AND** a cloud parser runtime is not reported ready merely because its configuration is available

#### Scenario: Parser status uses exact availability and readiness tuples

- **WHEN** the snapshot projects the selected document parser
- **THEN** `local_pipeline` is `available/not_applicable`
- **AND** `docling_local` is `available` with `ready|unavailable` from the fixed Docling probe
- **AND** `qwen_ocr` is `available|unavailable` from configuration with runtime `not_observed`

#### Scenario: Entering the lab refreshes only the quality snapshot automatically

- **WHEN** an authenticated member enters `#/lab`
- **THEN** the Web requests a fresh quality snapshot and displays its `checkedAt`
- **AND** it does not automatically call the legacy runtime-status endpoint in parallel
- **AND** that legacy refresh remains available only as a separate explicit action

### Requirement: Fixed readiness probes MUST remain credential-free and content-free

The snapshot MAY issue bounded credential-free GET requests only to the code-owned fixed loopback
AnythingLLM `/api/ping` and Docling `/ready` targets. It MUST NOT submit content, run generation,
parse a document, retrieve knowledge, query a catalog or mutate either service.

#### Scenario: Snapshot checks optional loopback components

- **WHEN** the quality snapshot collects AnythingLLM and Docling readiness
- **THEN** it uses only the fixed credential-free GET health probes with no user content
- **AND** a run-detail inspection performs no such probe

### Requirement: Knowledge readiness MUST NOT assert downstream disclosure state

The knowledge snapshot MUST report `connectionScope=fixed_loopback` and
`downstreamDisclosure=not_observed`. AnythingLLM configured/readiness MUST NOT be used to infer
whether a downstream embedding or LLM provider received content. The snapshot MUST NOT claim
`sourceLeavesDevice=false`.

#### Scenario: Local AnythingLLM health probe succeeds

- **WHEN** the fixed loopback AnythingLLM endpoint reports ready
- **THEN** the snapshot reports only the local connection readiness and configured engine identity
- **AND** downstream disclosure remains not observed rather than being reported as local-only

### Requirement: Attended acceptance evidence MUST be content-free and cannot be inferred

The Alpha.2 acceptance matrix MUST distinguish attended real-data rows from automated tests. Its
shareable evidence MUST contain only scenario/build/configuration version, anonymized fixture class,
pass/fail, duration band, failure stage and a non-sensitive note. A service-ready result or automated
pass MUST NOT mark an attended row complete.

#### Scenario: Operator completes a real-data row

- **WHEN** the operator has manually checked the input, product result and expected lifecycle
- **THEN** the row may be marked attended with a redacted evidence record
- **AND** no prompt, answer, report text, filename, child fact, resource label or credential is
  copied into source control

#### Scenario: Only automated coverage exists

- **WHEN** unit, integration or later browser E2E tests pass without the attended exercise
- **THEN** the corresponding real-data row remains incomplete

### Requirement: Browser E2E and quality evaluation MUST remain separate staged deliverables

Real-browser workflow automation and a versioned quality evaluation set MUST have independent
fixtures, implementation tasks and release evidence. The first single-run/context-inspector slice
MUST NOT claim either deliverable, quantitative accuracy or a release threshold.

#### Scenario: First quality-lab slice ships

- **WHEN** read-only diagnostics and their focused contract tests pass
- **THEN** browser E2E and metric tasks remain open until their own evidence is reviewed
- **AND** the product remains a supervised local Alpha with `productionReady=false`

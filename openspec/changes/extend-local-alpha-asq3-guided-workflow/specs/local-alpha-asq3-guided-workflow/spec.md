## Purpose

Define a reviewed local ASQ-3 workflow that supports correctable drafts, safe source preview,
provider-neutral OCR suggestions, and one-report real-model conversations without allowing extraction or
model output to become family fact automatically.

## ADDED Requirements

### Requirement: ASQ-3 drafts MUST be atomically editable

Either authenticated active spouse MUST be able to replace the complete structured payload of an
existing draft at its exact current version and MAY replace its one retained source in the same
operation. A successful update MUST increment the version and update its timestamp; this Alpha does
not add a last-editor field. Omitting a replacement source MUST preserve the prior source exactly. A
source replacement and structured edit MUST commit together or not at all. Confirmed and superseded
reports MUST remain immutable.

Every update MUST require a new acknowledgement that all fields were reviewed against the currently
retained or replacement source. Stale, absent, cross-household, wrong-state, invalid-source, or invalid-
field input MUST fail without changing the previous draft or source.

#### Scenario: Spouse corrects a draft without replacing its source

- **WHEN** an active spouse submits a complete reviewed report at the exact draft version and omits a
  replacement source
- **THEN** the structured draft advances one version while the retained source bytes and metadata stay
  identical

#### Scenario: Spouse replaces source and fields together

- **WHEN** an active spouse submits a valid replacement image and corrected complete report at the
  exact draft version
- **THEN** both become the next draft version atomically and the former source is no longer returned

#### Scenario: Confirmed report is edited

- **WHEN** any spouse attempts to edit or replace the source of a confirmed or retired report
- **THEN** the service rejects the operation without rewriting its content, source, provenance, or
  lifecycle

#### Scenario: Omitted-source request is one version stale

- **WHEN** a draft update without replacement source presents the immediately prior version
- **THEN** the service returns a fixed version conflict rather than claiming an exact replay without
  request-side source evidence

### Requirement: Source preview MUST remain local and transient

The Web UI MUST allow an authenticated spouse to preview the exact pending or retained PDF, JPEG, or
PNG source inline. It MUST validate retained response type and byte count, use a transient object URL,
and revoke that URL when preview closes, source/report changes, session ends, or identity changes.
JPEG/PNG MUST render as non-executable images. PDF MUST use a sandboxed viewer without script, form,
download, popup, same-origin, or top-navigation capability; an unsupported browser MUST offer the
existing attachment download and manual-entry path.

Preview MUST NOT trigger OCR or generation and MUST NOT persist source bytes or file names in browser
storage, cache APIs, logs, or telemetry.

#### Scenario: Family previews a retained PDF

- **WHEN** an active spouse opens preview for an authorized retained PDF
- **THEN** the page fetches it with existing authenticated no-store controls and displays only a
  sandboxed transient blob or an explicit download fallback

#### Scenario: Identity changes while preview is open

- **WHEN** logout, expiry, or account switch occurs while a preview exists
- **THEN** the object URL is revoked and no source from the prior identity remains rendered

### Requirement: OCR assistance MUST be explicit and provider-neutral

The local Alpha MUST invoke OCR only after an authenticated active spouse explicitly requests
assistance. It MUST select one exact provider, default to `local` when unset, expose its `local` or
`cloud` execution class without secrets, and never silently fall back between providers. The exact
local-Alpha provider IDs are `local` and `aliyun`; `aliyun` is the current cloud provider.
Generation-provider configuration or approval MUST NOT enable cloud OCR.

Cloud mode MUST require dedicated credentials, an allowlisted endpoint, enablement, explicit consent,
and independent family-data approval. Aliyun MUST accept JPEG/PNG only and MUST NOT receive PDF bytes
or locally rendered pages. Local mode MAY recognize JPEG/PNG and MUST support valid PDF only by
same-machine transient rendering of at most 20 pages at 200 DPI within the upload limit. It MUST NOT
parse embedded PDF text, execute PDF actions, persist pages, or present a partial result as complete.
BMP remains rejected. PDF/JPEG/PNG manual upload MUST work when OCR is unavailable.

#### Scenario: Default local mode extracts a PNG

- **WHEN** no OCR mode is configured and an active spouse explicitly submits a valid PNG
- **THEN** local OCR returns transient suggestions labelled `local` and makes no cloud request

#### Scenario: Local mode extracts a bounded PDF

- **WHEN** a valid PDF of at most 20 pages is explicitly submitted and local OCR is available
- **THEN** pages are rendered and recognized locally in order, transient page buffers are cleaned up,
  and all suggestions remain unsaved pending human review

#### Scenario: Cloud mode receives a PDF

- **WHEN** cloud mode is selected and the current source is a PDF
- **THEN** OCR is disabled with a truthful image-only explanation, no PDF or page bytes leave the
  machine, and preview/manual entry continue

#### Scenario: Cloud adapter exists but family-data approval is absent

- **WHEN** cloud credentials or adapter code exist but the independent OCR approval gate is false
- **THEN** no source bytes leave the local runtime and the UI offers manual entry

### Requirement: OCR candidates MUST preserve uncertainty

Validated OCR output MUST be mapped conservatively into only questionnaire interval, assessment date,
five domain scores, and explicitly printed source zones. The service MUST NOT calculate zones from
scores, infer missing values, retain questionnaire item text, or return raw OCR text/full word lists.

Every field candidate MUST be `suggested`, `uncertain`, or `missing`, with bounded source locations and
nullable 0–100 provider confidence when available. Missing confidence MUST remain null. Low confidence,
conflicting evidence, invalid dates/intervals, out-of-range scores, and unsupported zone text MUST NOT
be silently promoted to a selected valid value. Confidence MUST be described as recognition metadata,
not correctness probability or save authority.

#### Scenario: OCR returns a clear score and an ambiguous zone

- **WHEN** one domain score has one valid high-confidence candidate but its printed zone is absent or
  conflicting
- **THEN** the score may be suggested while the zone remains uncertain or missing for manual entry

#### Scenario: OCR omits confidence

- **WHEN** the selected adapter returns bounded text/locations without confidence for a candidate
- **THEN** the candidate is marked uncertain with `confidence=null`, not zero or confirmed

### Requirement: OCR MUST NOT cross the human review boundary

OCR responses MUST remain transient suggestions and MUST NOT create, update, confirm, deactivate, or
discard any report. After the latest OCR response or any field/source change, the browser MUST require
the user to review the complete ordinary ASQ-3 form against the displayed source and explicitly
acknowledge that review before create or update. Persistence MUST accept only the strict report/source
contract, never confidence, raw OCR output, mapper decisions, or an extraction response object.

Only the wife MAY subsequently confirm the stored draft through the existing separate lifecycle
operation. No confidence threshold, all-fields-found result, retry, or provider success MAY substitute
for that confirmation.

#### Scenario: All OCR candidates have high confidence

- **WHEN** OCR suggests every required field with high confidence
- **THEN** nothing is stored until a spouse reviews the complete form and submits it, and the resulting
  record is still only a draft

#### Scenario: OCR fails or a stale result arrives

- **WHEN** OCR is rejected, times out, returns invalid output, or completes for an earlier source,
  report, session, or identity
- **THEN** it changes no draft/lifecycle state, does not render stale candidates, and leaves manual
  entry available with a fixed content-free error

### Requirement: A new conversation MAY bind one confirmed ASQ-3 report

The new-conversation UI MUST allow zero or one active confirmed ASQ-3 report to be selected. Draft,
retired, absent, unauthorized, and cross-household reports MUST NOT be selectable through the exact
local Alpha API/core path. The first accepted turn MUST persist the selected coordinate, confirmed
version, and generation-path flag inside the encrypted canonical turn request envelope v2. The
conversation and first turn MUST use the existing atomic persistence transaction, and the exact local
Alpha conversation service MUST treat the first turn's coordinate as its application-level binding.
Legacy v1 turns and existing conversations MUST remain unbound and MUST NOT be inferred or backfilled.

This change MUST NOT describe that binding as a database-native conversation/report foreign key or an
immutable conversation-column constraint. Continuations MUST reject a new selector, recover only the
first-turn coordinate, and resolve that exact confirmed version before entering the generation path.
A newer same-stage report or global UI selection MUST NOT replace it automatically.

For a bound conversation, the generation-provider context MUST contain only the selected report's
interval, assessment date, and five reviewed score/zone pairs, labelled as parent-reviewed ASQ-3
results. Source bytes, file name, notes, OCR text/candidates/confidence/locations, lifecycle provenance,
raw report ID, and other reports MUST NOT be included in that context.

#### Scenario: Member starts a report-bound real-model conversation

- **WHEN** a member selects one active confirmed report and sends the first ordinary provider-backed
  turn
- **THEN** the first turn's encrypted envelope persists that exact report/version as the application's
  canonical binding and only its minimal reviewed field projection enters the generation-provider
  context

#### Scenario: Selected report becomes inactive before first-turn admission

- **WHEN** the selected report is deactivated, absent, or unauthorized when the first turn resolves it
- **THEN** the application does not enter the generation branch, stores no conversation or turn, and
  returns a fixed non-enumerating failure

#### Scenario: Bound report is later deactivated

- **WHEN** the family deactivates the report bound to an existing conversation
- **THEN** history remains readable and a later continuation whose preflight observes that state fails
  without silently switching report or dropping report context

### Requirement: Every bound turn MUST record ASQ-3 generation-path provenance

Every turn in a report-bound conversation MUST persist the bound report coordinate/version and a
boolean `usedForGeneration` in its encrypted canonical request envelope. The API MAY project this as
`not_disclosed` or `disclosed`, but MUST define `disclosed` only as “the application included the
minimal report projection in the generation-provider branch.” It MUST NOT present that value as proof
of network transmission, provider acceptance, or upstream receipt.

A `provider` or `provider_fallback` orchestration result MUST store `usedForGeneration=true`; local
safety/policy handling MUST store false. Because the current provider abstraction does not expose
transport-stage evidence, a fallback MUST remain an application-path signal and MUST NOT claim whether
failure occurred before or after transport.

Authorized conversation/turn projections MUST expose enough bounded report provenance and disposition
to render a truthful source badge. UI copy MUST say whether context was included in the model call and
MUST NOT claim upstream receipt merely because the conversation is bound or the branch flag is true. A
replay found in storage before generation MUST return stored provenance without another provider call
or disposition change; this change does not promise pre-provider single-flight for simultaneous first
requests.

#### Scenario: Local policy answers before model invocation

- **WHEN** a bound turn is handled locally before any provider request
- **THEN** the stored turn says `not_disclosed` and the UI says ASQ-3 was not included in the model call

#### Scenario: Provider branch returns a fallback

- **WHEN** orchestration enters the provider branch with the minimal ASQ-3 projection and returns a
  provider fallback
- **THEN** the fallback turn retains `disclosed` with the exact report/version provenance while the UI
  makes no claim that the upstream provider received it

### Requirement: Combined workflow MUST retain existing authority and purge boundaries

Draft editing, source replacement, preview, OCR, report selection, and bound continuation MUST require
the existing active loopback session and fresh household/member authority. Mutations and OCR disclosure
MUST require existing same-origin and CSRF controls. PostgreSQL MUST enforce member-private conversation
ownership, guarded draft-only report updates, confirmed report immutability, and FORCE RLS with narrow
grants. This change does not add PostgreSQL conversation/report references or binding constraints.

If stop-use, member revocation, report deactivation, or loss of authority is already visible at request
preflight, the operation MUST be rejected. Successful active-payload purge MUST remove ASQ-3
payload/source rows and all conversation/turn rows whose encrypted envelopes contain the application
binding before reporting completion. Deleting one conversation MUST delete only its turns and embedded
binding, never the shared report. Public errors, logs, metrics, migration evidence, and browser
persistence MUST contain no report fields, OCR content, filenames, source bytes, credentials, or stable
raw family coordinates.

The local Alpha MUST document that report lookup, provider invocation, and final turn persistence do
not share one database transaction. It MUST NOT claim that a deactivation, revocation, stop-use, or
purge racing after preflight is fenced before provider-adapter use. Database-native binding constraints,
transactional provider-dispatch authority fencing, and concurrent first-turn single-flight MUST remain
explicit follow-up work before production use.

#### Scenario: Household purge completes

- **WHEN** maintenance reports successful active-payload purge
- **THEN** no draft source, report payload, OCR-related transient persistence, or turn envelope that
  contains application binding/generation-path provenance remains in active storage

#### Scenario: Deactivation races after provider preflight

- **WHEN** a bound report passes the application preflight and is deactivated concurrently before the
  provider branch and final turn save complete
- **THEN** this Alpha makes no guarantee that adapter use was prevented, and documentation identifies a
  transactional deactivation/stop-use fence as required production hardening

## Context

ASQ-3 reports are currently source-backed immutable records after creation: a spouse can discard a
draft, but correcting it requires creating another report. The browser downloads sources but cannot
preview them alongside the form. The generation workspace persists provider/model provenance but has
no report context coordinate. An Aliyun OCR image adapter exists, yet it is deliberately not composed
into the local Alpha and is independently blocked for real family data. Testing must not depend on
that cloud approval.

The combined workflow must keep three truths separate:

1. the retained source is evidence;
2. OCR output is an untrusted suggestion;
3. only a user-reviewed draft can later become a confirmed report and model context.

## Goals / Non-Goals

**Goals:**

- Correct a draft and replace its source without creating an ambiguous partial state.
- Preview the exact retained or pending source locally.
- Use provider-neutral OCR, defaulting to local processing for tests, and expose uncertainty honestly.
- Preserve the existing manual-review and wife-confirmation boundaries.
- Bind one confirmed report to one new private conversation in the exact local Alpha application path
  and persist whether each turn entered the generation-provider branch with that report context.

**Non-goals:**

- Cloud PDF OCR or embedded-text parsing, questionnaire-item extraction, automatic scoring, medical conclusions, multiple
  report context, confirmed-report editing, background OCR, or production enablement

## Component Boundaries

- `packages/db` owns draft compare-and-swap updates, optional atomic source replacement, protected
  payload/source writes, immutable confirmed records, versioned encrypted turn request envelopes,
  exact migration attestation, and purge integration. The current schema does not add a
  conversation/report foreign key or dedicated ASQ-3 provenance columns.
- `packages/providers` exposes a provider-neutral OCR port and capability metadata. A local adapter
  owns bounded same-machine PDF rendering plus recognition; Aliyun remains image-only. Adapters do not
  know about reports, drafts, field persistence, or confirmation.
- `packages/local-alpha-core` owns the minimal confirmed ASQ-3 provider-context projection and the
  application rule that only the coordinate stored in a conversation's first-turn envelope may be
  used on continuation. It records whether orchestration returned through the provider or
  provider-fallback branch; this is generation-path evidence, not transport or upstream-receipt proof.
- `apps/pilot-api` owns strict schemas, source admission, OCR enablement/approval checks, content-free
  public failures, conservative OCR-to-field candidate mapping, draft update serialization, and
  conversation first-turn binding admission.
- The Web UI owns transient local preview, candidate display, manual corrections, explicit review
  acknowledgement, and the one-report selector. Browser state is not authoritative.

## Draft Editing and Source Replacement

`PATCH /pilot/v1/asq3-reports/:id/draft` accepts exactly an expected version, a complete structured
report, a fresh source-review acknowledgement, and either no source or one complete replacement
source. The repository locks the household report row and admits only an active `draft` at the exact
version. It protects all changed material before issuing one update.

- Without `source`, the exact retained source bytes, protected container, media metadata, fingerprint,
  and file name are preserved.
- With `source`, the new file passes the same size, canonical base64, file-name, media-type, and magic
  checks as create. Report payload and source are replaced in the same transaction.
- Success increments the report version and updates its timestamp. The existing creator provenance is
  unchanged; this migration does not add a last-editor column. Failure changes neither old structured
  data nor old source.
- Confirmed or superseded rows cannot be edited or source-replaced. Correction after confirmation is a
  new independent report, preserving the existing report as history.
- A replacement-source retry may return the completed version only when the complete requested report
  and replacement source match it. Because an omitted source has no source fingerprint in the
  request, a request one version behind returns a fixed conflict instead of claiming an exact replay.
  Other stale or conflicting reuse also returns a fixed conflict.

The existing wife confirmation operation consumes the current draft version. Any edit invalidates a
previously rendered confirmation action and requires the wife to reload and confirm the new version.

## Inline Preview

The Web UI fetches a retained source through the existing authenticated source endpoint, validates
the returned type and byte count against server metadata, and creates a short-lived object URL. A
pending local file may be previewed directly after the same client-side type and size admission.

- JPEG/PNG render as an `img` with no executable interpretation.
- PDF renders in a sandboxed preview frame without forms, scripts, same-origin privilege, downloads,
  popups, or top navigation. If the browser cannot render it, the UI offers the existing attachment
  download and manual entry instead of claiming preview success.
- Closing the preview, replacing the selected file, logout, expiry, identity switch, or navigation to
  another report revokes the object URL and removes the preview node.
- Preview does not invoke OCR or generation, and bytes/file names are not written to localStorage,
  sessionStorage, IndexedDB, Cache Storage, logs, or telemetry.

## OCR Mode and Message Flow

1. The user selects a source and explicitly chooses **Extract suggestions**. Selection, preview, save,
   or edit never starts OCR implicitly.
2. Exact local-Alpha configuration selects provider ID `local` or `aliyun`; absent operator selection
   resolves to `local`. The status response exposes the effective provider and its `local`/`cloud`
   execution class. A switch applies only to a new explicit request, without implicit retry or
   fallback.
3. Local mode uses macOS Vision through the host `xcrun swift` toolchain. JPEG/PNG are recognized
   directly. A PDF is magic-validated and rendered on the same machine to non-persistent images, at
   most 20 pages at 200 DPI within the source-size limit. It does not parse embedded text, execute
   actions, follow external references, or retain page buffers after the synchronous request.
4. Aliyun cloud mode additionally requires dedicated credentials, an allowlisted endpoint, operator
   enablement, explicit request consent, and independent family-data approval. It admits JPEG/PNG only;
   PDF bytes and locally rendered pages never leave the machine in this change.
5. The adapter returns bounded recognition evidence and optional confidence. A versioned conservative
   mapper emits candidates only for interval, date, five scores, and explicitly printed zones; it does
   not calculate zones or retain questionnaire item text.
6. The response contains bounded candidates, optional confidence, page-qualified locations, mapper
   version, effective mode, and redacted adapter provenance. Raw OCR/full word lists, request IDs,
   filenames, bytes, and stable family/report IDs are not returned or persisted.
7. Every populated value remains visibly an OCR suggestion. The user may accept, correct, or clear it,
   then must separately acknowledge full source review before create/update.

The extraction request is synchronous and bounded by the existing provider timeout. There is no OCR
job table, retry queue, background retry, or extraction history in this change. A manual retry is a
new explicit OCR request and, for Aliyun, requires fresh request consent. The system may record only
content-free counters and latency categories.

### PDF boundary

ASQ upload admits PDF/JPEG/PNG whether OCR is available. Local OCR supports PDF only through the
bounded transient rendering above. Encrypted, malformed, over-limit, timed-out, or unsupported PDFs
return a fixed local PDF failure, clean up every page buffer, and preserve preview/manual entry; a
partial result is never presented as complete. Cloud mode disables PDF OCR truthfully and must not
relabel PDF bytes, send them to an image endpoint, or capture screenshots. BMP remains outside the ASQ
source contract.

## Candidate and Confidence Semantics

Each candidate is one of:

- `suggested`: one schema-valid value has sufficient mapped evidence;
- `uncertain`: a bounded value is plausible but confidence is absent/below the reviewed threshold or
  evidence conflicts;
- `missing`: no bounded candidate is available.

Confidence, when present, is the adapter's bounded 0–100 recognition confidence aggregated by a
documented mapper rule. It is not correctness probability, is not comparable across adapters or
versions, and never authorizes persistence. Missing confidence remains `null`, not zero. Conflicting
values cannot be silently resolved; they are returned as `uncertain` without a selected value or as a
bounded candidate choice set. Out-of-range scores, invalid dates/intervals, and unsupported zone text
are omitted as `missing` rather than coerced.

Even a `suggested` value remains visually marked until the user reviews the complete form. Save accepts
only the ordinary strict ASQ report schema, never an OCR response object, OCR confidence, or mapper
decision. Confirmation remains a later wife-only operation on the stored draft.

## OCR Failure Handling

Public outcomes use fixed categories such as `ocr_disabled`, `ocr_local_unavailable`,
`ocr_pdf_unsupported`, `ocr_pdf_limit_exceeded`, `ocr_pdf_render_failed`, `ocr_not_approved`,
`ocr_unsupported_media`, `ocr_authentication_failed`, `ocr_rate_limited`, `ocr_timeout`,
`ocr_response_invalid`, and `ocr_upstream_unavailable`. They do not echo provider messages, OCR text,
file names, credentials, coordinates, or upstream request IDs.

Any admission, approval, timeout, provider, parsing, mapping, cancellation, or stale-response failure
leaves the current form, selected source, retained draft, and lifecycle unchanged. The page offers
manual entry and an explicit retry where appropriate. A late result from an earlier file, report,
session, or identity is discarded before rendering.

## Confirmed Report Conversation Binding

The new-conversation UI may select zero or one report from the active `confirmed` collection. Drafts,
deactivated reports, and another household's coordinates are absent. Selection creates no database
row and makes no provider call.

The first-turn request may include one `asq3Report: {id, version}` coordinate. Before entering the
generation path, the API/core resolves the member-owned active confirmed report at that exact version
and builds an immutable in-memory context snapshot. Conversation and first-turn rows still commit in
the existing transaction; the report coordinate and `usedForGeneration` boolean are inside the
first turn's encrypted canonical request envelope v2. Ordinary and legacy v1 turns have no report
context.

The generation-provider input contains only interval, assessment date, and all five reviewed
score/zone pairs, labelled as parent-reviewed ASQ-3 report results. It excludes the source, filename,
notes, OCR values, confidence, locations, report ID, spouse identity, lifecycle timestamps, and other
reports. Existing child-profile and bounded same-conversation context rules remain unchanged.

A turn stores `usedForGeneration=true` when orchestration returns `provider` or `provider_fallback`,
and false for a local safety/policy result. The API projects this as `disclosed`/`not_disclosed` for
backward-compatible UI data. In this Alpha, `disclosed` means that the application included the ASQ-3
projection in its generation-provider branch; it does not attest that bytes crossed the network or
that an upstream service received them. In particular, a provider fallback cannot distinguish every
pre-transport failure from a post-transport failure. UI copy must describe this as “included in the
model call” rather than an upstream receipt guarantee.

Within the exact composed local Alpha service, the first turn is the canonical application binding.
Continuation rejects a new selector, reloads that first-turn coordinate, and resolves the same
confirmed version; global selection changes and newer same-stage reports are ignored. If the report is
already deactivated, absent, corrupted, or unauthorized at the continuation preflight, history remains
readable and the new turn returns a fixed unavailable result. The system does not deliberately switch
to another report or continue without the bound context.

## Persistence, Authority, and Purge

The ordered migration after `0008` changes no table shape. It updates the existing ASQ-3 transition
trigger to admit exact one-version draft edits, adds a household-scoped draft-update RLS policy and
narrow payload/source update grants, and advances the purge migration ledger. Trigger and RLS rules
enforce draft-only database updates, exact version increments, immutable confirmed content, and active
household/member authority. They do not enforce conversation/report referential integrity.

ASQ-3 conversation provenance reuses the already encrypted turn request column through canonical
envelope v2: report ID, confirmed version, and `usedForGeneration`. The repository validates that
envelope and preserves it on stored replay. The exact conversation service derives its binding from
the first turn. A generic repository caller is not a database-level invariant boundary and could
construct inconsistent per-turn coordinates; production must not treat this Alpha convention as a
foreign key or immutable conversation column.

Either active spouse may edit/replace/discard a draft. Only the wife may confirm or deactivate. OCR is
available to either active spouse only through the independent approved configuration. Conversation
selection and continuation remain member-private although the underlying confirmed report is shared
by the household.

Fresh admission and database authority checks block preview, edit, OCR, selection, and continuation
for a household already in stop-use. Active-payload purge removes report/source rows and the turn rows
whose encrypted envelopes contain application bindings. Per-conversation deletion removes its turns
and therefore its binding, never the ASQ-3 report. Logs, metrics, public failures, migration evidence,
and browser persistence contain no report values, OCR content, filenames, bytes, or raw family
coordinates.

## Local Alpha Limits and Deferred Production Hardening

The report lookup, provider call, and turn save are separate operations; no database transaction or
report lock is held across the external call. Therefore, a deactivation, member revocation, or
household stop-use that races after the preflight can occur after context has entered the provider
branch, even though a later database write or subsequent turn is denied. The Alpha must not claim a
transactional stop-use/deactivation fence for this interval.

Likewise, a replay found in storage returns persisted provenance without another provider call, but
two concurrent first-turn requests can both reach the provider before the unique database insert
converges them. This is acceptable only for the attended local Alpha boundary.

Production hardening is deferred to a later change and requires explicit design for:

- database-native conversation/report coordinates, household-consistent foreign keys, and immutable
  binding constraints;
- a transactional admission/lease or epoch fence spanning provider dispatch semantics, deactivation,
  revocation, stop-use, and purge;
- pre-provider single-flight/idempotency fencing; and
- provider-specific transport-attempt/acceptance evidence if the product needs stronger wording than
  “included in the model adapter call.”

## APIs

- `PATCH /pilot/v1/asq3-reports/:id/draft` accepts exactly
  `{expectedVersion, report, reviewedAgainstSource, source?}` and returns the authoritative bounded
  report collection.
- `GET /pilot/v1/asq3-reports/ocr/status` returns the effective provider and bounded capabilities
  without credentials.
- `POST /pilot/v1/asq3-reports/ocr-preview` accepts exactly
  `{source:{mimeType,dataBase64}, cloudDisclosureConsent?}` plus CSRF and returns transient candidates,
  effective provider, and redacted adapter provenance. Local admits PDF/JPEG/PNG; current Aliyun cloud
  mode admits JPEG/PNG with explicit consent.
- The existing authenticated source GET remains the preview/download byte source; preview uses fetch
  plus a transient object URL rather than an inline public URL.
- `POST /pilot/v1/private-conversations` gains optional `asq3Report: {id, version}`; continuation
  routes accept no report selector and use only the coordinate recovered from the first turn.
- Conversation and turn projections gain nullable authorized report-binding metadata plus the
  generation-path flag projected as `disclosed`/`not_disclosed`.

All mutation responses are `no-store`. Unknown, cross-household, inactive, malformed, and absent
report coordinates use the existing non-enumerating public result.

## Deployment and Verification

The implementation advances the exact migration ledger and every bootstrap/offline marker together.
Tests must cover atomic update/replacement, immutable confirmed reports, preview cleanup, OCR approval
gates, local JPEG/PNG/PDF, cloud PDF/BMP rejection, confidence absence/conflict, stale OCR responses,
explicit review after OCR, application-level one-report binding, local-policy generation-path evidence,
provider-fallback evidence semantics, deactivation preflight behavior, RLS isolation, and purge.

Local OCR is the test default. Cloud family OCR stays disabled until independent approval. Synthetic
contracts precede real-data exercises; local PDF fixtures cover bounds, encrypted/malformed input,
render timeout, cleanup, and no cloud call.

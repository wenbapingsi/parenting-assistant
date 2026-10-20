## Data shape and compatibility

New protected child-profile envelopes use canonical version 2 and contain exactly `nickname`,
`birthDate`, `observedAt`, `interests`, and `routineNotes`. `observedAt` is a `YYYY-MM-DD` date between
birth date and the local Node process calendar date. The attended loopback Web and API run on the same
machine, so this matches the operator-visible date instead of rejecting the new local day while UTC is
still on the previous day. It dates the time-varying interests and routine, not the stable child
identity.

The complete `PUT /pilot/v1/child-profile/draft` contract is a bootstrap/recreation path, not a general
whole-aggregate editor. It accepts all five fields only when both active draft and confirmed snapshots
are absent. Its `expectedVersion` must equal the repository's global history high-water mark, including
after discard or deactivation, and persistence allocates `high-water + 1`. A stale coordinate conflicts;
an active snapshot makes the complete write invalid. This preserves monotonic history while preventing
the complete shape from bypassing the narrow editors.

After an active profile exists, the API exposes two strict write contracts. `identity-draft` accepts
only optimistic version plus `nickname`/`birthDate`; `observation-draft` accepts only optimistic version
plus `observedAt`/`interests`/`routineNotes`. The server loads the current draft or confirmed snapshot and
merges only the permitted field group before creating the next immutable draft revision. This keeps one
encrypted revision and lifecycle for provenance without allowing a stage form to modify stable identity.
Unknown or cross-group fields fail schema validation.

The reader continues to accept canonical version 1 envelopes. Since those envelopes lack an
observation date, it derives one from the revision's original confirmation time when present, otherwise
its update time. The conversion is in-memory only; old ciphertext is not rewritten. New writes always
use version 2.

## Timeline and lifecycle

The existing immutable revision lifecycle remains the authority and audit boundary. A family starts a
new stage from the latest draft/confirmed basics, changes only the observation date and time-varying
fields, saves a new draft, and confirms it through the existing wife/family-steward action. A separate
identity-correction action changes only nickname/birth date and enters the same confirmation lifecycle.
Confirmed active or superseded revisions form the usable age timeline; draft/discard/deactivation
labels remain visible so the page does not silently turn unconfirmed input into history.

The Web first groups only consecutive version-ordered entries whose observation signatures are exactly
equal (`observedAt`, ordered interests, and routine notes), selects the strongest status/newest version
as that run's representative, then sorts the representatives by observation date and version. A repeat
after an intervening different observation remains visible. This is presentation-only deduplication over
the most recent ten profile revisions returned by the server: encrypted revisions are unchanged and older
versions remain subject to the existing retention boundary. Completed month age is derived from birth date
without persisting a second age value. The server remains authoritative for date validation.

Historical revisions may embed an earlier birth date because identity corrections and journal observations
share one immutable aggregate. Rendering each revision against its own birth date would make the same
observation appear at different ages after a correction. The journal therefore selects one authoritative
birth date for the whole render: active confirmed profile first, active draft only when confirmed is absent,
then the newest available history entry when neither active snapshot exists. Every representative entry is
recalculated with that date. This is a read-time label only and never rewrites protected history; a pending
identity correction does not change confirmed journal ages before confirmation.

## Web information architecture

The Web presents stable identity and dated observations as separate child-record modules. “基础资料”
contains only the saved nickname and birth date plus an explicit add/edit task. “成长日志” is the
product label for the existing dated interest and routine observations; it defaults to the saved
timeline and exposes an explicit add/edit task containing only `observedAt`, `interests`, and
`routineNotes`.

Both modules default to saved-data query views on direct navigation or refresh. Changing an inner view
does not persist, confirm, deactivate, or call a provider. A failed write leaves the corresponding edit
input available for correction, while a successful durable save or explicit cancel returns to its query
view. Equal-to-baseline input is handled locally and does not allocate a redundant revision.

The UI separation does not create a second aggregate: both modules continue to use the current encrypted
immutable revision, optimistic version, and wife-confirmation lifecycle. Before the first active profile,
the basic editor stages identity in page memory and hands off to the journal editor; the first journal save
submits one complete bootstrap draft against the current high-water version. Refresh, logout, session
invalidation, or account switch clears the page-only identity. Explicit reload warns before replacing it or
other dirty editor input.

Once a server draft exists, a shared lifecycle review shows its complete identity and observation values
before confirmation or discard. The editor for the other field group is blocked until that draft is
resolved, while an initial draft can be reopened from either editor for review. This prevents two visually
separate modules from creating competing active drafts. The growth-journal editor never exposes stable
identity as editable input and the identity editor never exposes journal fields.

Route-driven data loading is opportunistic rather than authoritative over local work: it skips profile
reload whenever unsaved/staged input exists and must not replace a version-conflict screen. The explicit
reload action remains available but confirms before replacing local input. A `beforeunload` guard covers
browser refresh/close navigation, and explicit logout confirms before issuing the session deletion request.
Natural session expiry is different: credentials are already invalid, so it immediately runs the existing
session cleanup and clears all page-only profile state without offering a cancel path.

## Provider projection

Only the latest active confirmed snapshot enters a new provider request. Its projection adds
`observationDate` and `observationAgeMonths` alongside current `ageMonths`, interests, and routine notes.
The provider instruction must treat the latter fields as facts from the marked stage and must not call
them current when observation age is materially earlier than current age. Older timeline entries,
birth date, version metadata, drafts, and confirmation actors remain undisclosed.

This is intentionally a first longitudinal slice: the family can retain and inspect older observations,
while model comparison across multiple stages remains a later, separately provenance-bound change.

## Verification

Tests cover v2 normalization and encryption, v1 read compatibility, date bounds, age derivation,
provider projection/instructions, full-draft high-water recreation and active-state rejection, exact
narrow API schemas, lifecycle behavior, separate route/tab/view wiring, default query views, complete
draft review, page-only bootstrap/reload protection, no-op suppression, consecutive-only presentation
deduplication, authoritative-birth-date age labels, automatic-route conflict/dirty preservation,
beforeunload/logout confirmation, natural-expiry cleanup, field-group isolation, and failure preservation.
The full repository gates and strict OpenSpec validation remain required.

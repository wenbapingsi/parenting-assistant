## Data shape and compatibility

New protected child-profile envelopes use canonical version 2 and contain exactly `nickname`,
`birthDate`, `observedAt`, `interests`, and `routineNotes`. `observedAt` is a `YYYY-MM-DD` date between
birth date and the current UTC date. It dates the time-varying interests and routine, not the stable
child identity.

The first profile creation may submit all five fields because no identity exists yet. After creation,
the API exposes two strict write contracts. `identity-draft` accepts only optimistic version plus
`nickname`/`birthDate`; `observation-draft` accepts only optimistic version plus
`observedAt`/`interests`/`routineNotes`. The server loads the current draft or confirmed snapshot and
merges only the permitted field group before creating the next immutable draft revision. This keeps
one encrypted revision and lifecycle for provenance without allowing a stage form to modify stable
identity. Unknown or cross-group fields fail schema validation.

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

The Web sorts its bounded presentation by observation date, then version, and derives completed month
age from birth date without persisting a second age value. The server remains authoritative for date
validation.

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
provider projection/instructions, exact API schema, lifecycle behavior, and Web asset wiring. The full
repository gates and strict OpenSpec validation remain required.

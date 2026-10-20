## Context

The profile repository stores one encrypted snapshot containing stable identity and dated observations.
The Web currently derives up to ten timeline cards from profile history and collapses only adjacent equal
observations. That presentation split is useful, but the persistence lifecycle remains coupled.

This slice introduces a native journal aggregate without rewriting historical profile ciphertext. It is a
maintenance-first change: reliable CRUD, filtering, concurrency, and lifecycle come before assistant use.

## Domain and lifecycle

A native entry contains exactly `observedAt`, ordered `interests`, and `routineNotes`. Its public identity
is a UUIDv7 `journalId`; its lifecycle is `active | archived`; and each mutation advances an integer
version. Both active spouses may maintain these low-risk observations directly. Stable nickname and birth
date continue to use the existing profile confirmation lifecycle.

Creating or updating a journal entry requires a current confirmed profile. The confirmed birth date is
read under the same household authority transaction and constrains `birthDate <= observedAt <= today`.
The birth date is not copied into the journal payload. Correcting stable identity therefore changes only
the displayed calculated age, not journal bytes, IDs, versions, or counts.

## Storage and encryption

Migration `0016` creates `local_pilot_child_growth_journals` with household and UUID coordinates,
plaintext `observed_on` for bounded ordering/range filtering, optimistic `version`, lifecycle state,
PAF2 ciphertext, an idempotency key, creator and timestamps. The protected canonical envelope is
`[1,"child-growth-journal-entry/v1",{observedAt,interests,routineNotes}]` under a dedicated protection
purpose. Repository reveal cross-checks the protected date against `observed_on`.

The relation uses FORCE RLS, active-household/member checks, exact runtime grants, a transition guard,
household purge coverage, offline inventories, and a fail-closed down migration that refuses retained
rows. Permanent deletion proves removal only from the active relation.

## API and concurrency

The authenticated API exposes collection create/list and exact get/update/archive/restore/delete routes.
List defaults to active entries and uses inclusive date filters plus a stable opaque cursor ordered by
`observed_on DESC, created_at DESC, id DESC`. Create is member-bound and idempotent. Every other mutation
uses exact expected-version comparison; archived entries must be restored before editing. Cross-household
and absent coordinates share non-enumerating not-found behavior.

No journal route calls OCR, a catalog, a generation provider, or a knowledge engine.

## Legacy compatibility

Migration cannot decrypt protected profile history and therefore does not backfill. The Web continues to
derive a bounded compatibility section from the current confirmed revision and superseded revisions whose
`replaced_confirmed` or `deactivated_confirmed` retirement reason provides explicit confirmation
provenance. It collapses adjacent equal observation signatures but preserves A-B-A. Current unconfirmed
drafts and ambiguous pre-lifecycle `legacy_superseded` revisions are not promoted: migration 0006 cannot
reliably distinguish an old confirmed revision from an old draft after their confirmation markers were
cleared. Compatibility rows are labelled read-only and are excluded from native filters/cursors and native
mutation actions.

The old observation-draft route remains available only for older clients during this slice; the current
Web no longer calls it for growth-journal maintenance. Removing the legacy profile observation fields and
making first identity persistence fully identity-only requires a later envelope migration.

## Web interaction

`#/child/journal` remains the stable route and opens on the native list. Filters cover lifecycle and an
inclusive observation-date range. Entries open an in-page detail view; create and edit are explicit.
Archive, restore, and permanent delete act on the exact displayed version. Validation, conflict, and
service failures retain editor input. Journal request generations, abort controllers, dirty state, and
busy state are separate from child-profile state and are cleared on logout, session loss, or account
switch. No private coordinate is written to the URL or browser storage.

## Assistant boundary

Native journal entries are deliberately not projected into model context in E1.1B1. The current assistant
continues to use the confirmed profile compatibility observation. A later change must select native
entries explicitly, store the exact journal ID/version on every generated turn, and define archive/delete
and replay behavior before provider disclosure is enabled.

## Failure and rollback

- Invalid dates, shapes, controls, duplicate interests, missing confirmed identity, stale versions,
  inactive authority, stop-use, and capacity exhaustion fail without partial writes.
- Pagination and lifecycle filters are server-authoritative; load failure is not rendered as an empty list.
- The down migration restores the exact `0015` contract only when the native relation is empty.
- Rollback of Web/API code leaves the new protected rows retained but unreachable by old clients; it does
  not reinterpret them as profile revisions.

## Deferred work

- Identity-only profile envelope and migration of the first-profile workflow
- Explicit legacy-to-native re-encryption with provenance and duplicate review
- Per-turn native journal provenance and bounded multi-stage assistant retrieval
- Cross-ASQ/health/resource growth timeline and automatic quality insights

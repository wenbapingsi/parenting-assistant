## Why

The local Alpha presents interests and routine notes as a growth journal, but the saved data is still a
projection of whole child-profile revisions. Editing stable identity can therefore create another apparent
journal revision, while one dated observation cannot be maintained independently. This blocks reliable
long-term data maintenance even though the Web already separates “基础资料” and “成长日志”.

## What Changes

- Add an independently encrypted, household-scoped growth-journal aggregate with one UUID, optimistic
  version, observation date, active/archive lifecycle, and idempotent create contract per entry.
- Allow either active spouse to create, edit, archive, restore, or explicitly permanently delete a
  low-risk family observation without entering the stable-identity wife-confirmation workflow.
- Require a confirmed child profile only as the authority for birth-date validation and age display;
  journal mutations never create or replace a child-profile revision.
- Replace the growth-journal Web module's profile-draft editor with list, detail, create, edit, archive,
  restore, delete, bounded filters, and stable pagination backed by the new API.
- Keep previously confirmed profile observations visible in a separate bounded read-only compatibility
  section. Migration does not decrypt or silently copy historical ciphertext into the new table.
- Advance the exact database migration, RLS, purge/offline, upgrade, runtime-attestation, API, WebUI,
  retention, runbook, architecture, requirements, and traceability contracts together.

## Capabilities

### New Capabilities

- `local-alpha-growth-journal`: Independent maintenance of dated interests and routine observations in
  the supervised local Alpha.

## Non-goals

- Re-encrypting every legacy child-profile observation into the new relation during SQL migration
- Changing the stable child-identity draft/confirmation envelope or first-profile workflow in this slice
- Feeding native growth-journal entries to a generation provider before exact per-turn provenance exists
- Free-text diary entries, photos, inferred milestones, automatic development assessment, or medical advice
- Proving erasure from PostgreSQL WAL, filesystem snapshots, backups, exports, or old conversation turns

## Dependencies

- Existing confirmed child profile and protected-field keyring
- Existing local Alpha member/session/CSRF boundary and principal-scoped database transactions
- Existing UUIDv7, cursor, idempotency, optimistic-concurrency, RLS, purge, and permanent-delete patterns

## Rollout Assumptions

- Migration `0016` creates an empty native journal relation and never decrypts or rewrites an existing
  profile ciphertext.
- Existing confirmed profile observations remain readable through the bounded compatibility presentation.
- Newly saved journal entries become authoritative for the journal management module immediately, but do
  not enter AI answers until a later provenance-bearing context change.

## Breaking-change Impact

The exact local database contract gains ordered migration `0016`, a protected journal relation, policies,
grants, transition guard, and purge coverage. The `#/child/journal` module stops writing
`/pilot/v1/child-profile/observation-draft` for new entries and uses the new journal API. Existing profile,
ASQ-3, health-exam, toy, book, knowledge, and conversation records are not modified.

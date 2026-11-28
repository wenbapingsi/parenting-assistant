## Implementation and verification

- [x] Reuse the existing v1/v2 catalog semantics in a read-only, validated source snapshot.
- [x] Transfer each referenced original and an encrypted private catalog index using authenticated chunks.
- [x] Restore and verify a new file catalog while preserving versions, shared source aliases, publication history and withdrawal state.
- [x] Exercise the CLI and existing catalog reader on synthetic data and document the migration boundary.

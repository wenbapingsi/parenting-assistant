## Implementation and verification

- [x] Register catalog heads, ordered versions, exact object references and pending cleanup in an append-only migration.
- [x] Import a verified encrypted bundle and independently retain and authenticate the originals before committing the catalog.
- [x] Restore a private v2 file catalog from PostgreSQL and object storage for the existing catalog reader.
- [x] Exercise retries, interrupted import, reference release, restricted roles and upgrade/downgrade on synthetic PostgreSQL 17.

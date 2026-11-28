# Database package

`@parenting-assistant/db` implements the PostgreSQL persistence layer for the local Alpha. The
active schema is defined by the 18 migration pairs in [pilot-migrations](pilot-migrations/).
The previous mainline migrations are [archived for reference](../../legacy/db-migrations-mainline/).
The original repositories, test suites and documentation are available at the `pre-unification` tag.

## Schema and roles

`applyLocalPilotSqlMigrations` binds the active migration directory, schema and role coordinates on
a one-shot migrator connection. The migrator owns the dedicated database and schema. Issuance,
runtime requests and offline maintenance use distinct roles. The catalog checks verify the expected
roles, SQL functions, grants, tables, constraints, indexes and row-level security policies against
PostgreSQL 17. See [local-pilot-database.ts](src/local-pilot-database.ts).

The shared runner takes its migration directory explicitly.

```ts
const applied = await applySqlMigrations(pool, migrationDirectory);
const status = await getSqlMigrationStatus(pool, migrationDirectory);
```

Both calls acquire a session-scoped PostgreSQL advisory lock. The runner accepts only a contiguous
`0001_...up.sql` sequence, records the SHA-256 of the complete reviewed file in
`schema_migrations`, requires applied rows to be an exact repository prefix, and rejects removed or
changed applied files. It strips the reviewed outer transaction boundary and commits each migration
body and its ledger row atomically. Additional top-level transaction-control statements in a body
are rejected. There is intentionally no automatic down, drop, or clear operation.

## Request scope and protected fields

The runtime uses `PgIsolatedPrincipalTransactionPort` to set transaction-local
`app.household_id` and `app.member_id` before invoking business SQL. The repository rechecks
authority within the transaction. The connection is destroyed on commit or rollback. The separate
[FORCE RLS test](RLS_ENFORCEMENT_CHECKPOINT.md) exercises cross-household denial on a synthetic
table. Pilot catalog and live tests cover the application schema.

`NodeAes256GcmFieldProtector` remains the backward-compatible single-key profile. It writes and reads
the original `PAF1` envelope, whose byte layout, HKDF labels, context AAD, and 64-character keyed
fingerprint are unchanged. `PAF1` has no key ID and the class does not perform rotation.

`NodeAes256GcmKeyringFieldProtector` is the explicit rotation boundary. Its configuration names an
`activeKeyId`, one `fingerprintKeyId`, an optional single `paf1DecryptionKeyId`, and one to 32 distinct
canonical key entries. Key IDs are 1–31 lowercase ASCII characters matching
`[a-z][a-z0-9_-]*`; the 31-byte ceiling keeps every PAF2 envelope within the existing
plaintext-plus-64-byte storage contract. New ciphertext uses `PAF2`: the raw `PAF2` magic, key-ID length, and key-ID
bytes are stored before the nonce and are included verbatim in GCM AAD together with the existing
field context. Decryption resolves a `PAF2` key ID exactly and never tries other keys. A `PAF1`
envelope can be read only with the explicitly named legacy key. Unknown IDs, a missing legacy key,
duplicate IDs, duplicate master material, non-canonical IDs, context substitution, and purpose
substitution all fail closed with the fixed integrity/configuration errors. Base64url factories accept
only canonical unpadded 32-byte values and clear their decoded temporary buffers.

Encryption-key rotation and fingerprint-key migration are deliberately separate:

1. deploy the keyring with the current encryption key as active, the current key as
   `fingerprintKeyId`, and that same key as `paf1DecryptionKeyId`;
2. add a distinct new encryption key and make only it active, while retaining the old encryption key
   for PAF1/older PAF2 reads and keeping `fingerprintKeyId` unchanged;
3. re-encrypt stored fields through a separately reviewed, resumable workflow and prove no envelope
   still references a key before removing it.

Alpha also uses keyed fingerprints for lookups and idempotency. Changing `fingerprintKeyId`
requires a coordinated migration of all affected columns and writers.

## Runtime and maintenance

The runtime bundle provides the scoped proof, conversation, child profile, assessment, health,
toy, book, journal and review repositories. Offline purge is exposed separately through
`@parenting-assistant/db/local-pilot-purge` for the maintenance tool.
See [local-pilot-runtime.ts](src/local-pilot-runtime.ts) and
[local-pilot-purge.ts](src/local-pilot-purge.ts).

## Verification

`npm test --workspace @parenting-assistant/db` runs unit tests and static migration checks.
The live tests run when `PA_DB_MIGRATION_TEST_URL` points to a disposable PostgreSQL 17 test
database whose administrator can create isolated databases, roles and schemas. CI supplies this
service. Use synthetic data and a dedicated test administrator for this suite.

## Ciphertext object storage

`@parenting-assistant/db/blob-store` exposes the storage contract used by ADR-0007. Bind each store to a stable backend ID and a server-allocated, opaque namespace UUID for one family or deployment and one purpose. The filesystem adapter takes a canonical, application-owned directory with mode `0700`. The S3 adapter takes a client bound to a private, versioned bucket. The Alpha application still uses its existing persistence paths.

1. Encrypt the data in the owning service. Call `store.prepare('PAF2', ciphertext)` or supply an existing `PASQ1` report container. Preparation checks framing and hashes the ciphertext. Record the draft identity before calling `put`.
2. `put(draft, ciphertext)` conditionally creates the object and verifies the stored bytes. Persist the returned versioned reference with the authorized business record. After an uncertain outcome, call `reconcile(draft)`. A missing result describes that read only. Retry the original ciphertext with the same draft to avoid overwriting a concurrent publication.
3. `read(reference)` verifies the exact version, byte length, format and SHA-256. The owner must also authenticate the encryption context on decryption. After releasing the last business reference, `remove(reference)` deletes that exact version and permits repeated cleanup.

An interrupted filesystem write can leave a private `.pending-*` directory outside the readable object namespace. Inspect such directories only while all writers are stopped. See the [storage design](../../docs/adr/0007-object-storage-and-provider-credentials.md) for business authorization and migration requirements.

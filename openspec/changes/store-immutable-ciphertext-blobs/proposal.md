## Why

Report attachments will eventually move out of PostgreSQL. Before that migration, the service needs a tested way to store application-encrypted bytes and recover the exact object after a retry.

## What Changes

Define a scoped immutable BlobStore and implement a private local filesystem adapter and an S3-compatible adapter with an injected client. Exercise both with synthetic ciphertext. Allocate opaque keys on the server and verify ciphertext length and SHA-256 when reading.

## Impact

This change is limited to the storage layer. Local Alpha continues to use its existing upload, download, database, catalog and credential paths. Report migration, cloud credentials and direct client uploads are planned separately. See [ADR-0007](../../../docs/adr/0007-object-storage-and-provider-credentials.md).

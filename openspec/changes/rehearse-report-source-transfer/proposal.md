## Why

Families need the same original report and the same download permissions after a future storage migration. A synthetic round trip can verify these properties before introducing database references.

## What Changes

Exercise the transfer of ASQ-3 and health-exam PASQ1 containers from a disposable PostgreSQL database to the private filesystem BlobStore and back into an isolated database target. Verify the registered ciphertext, decryption context and existing content fingerprint.

## Impact

The rehearsal uses synthetic records and temporary storage. The report repositories remain the source for local Alpha uploads and downloads. A later batch will add the database migration, switch the authoritative source and handle object cleanup. See [ADR-0007](../../../docs/adr/0007-object-storage-and-provider-credentials.md).

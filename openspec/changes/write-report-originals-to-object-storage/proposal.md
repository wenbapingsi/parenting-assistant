## Why

Families can already read registered originals. Uploading or replacing a file also needs a recoverable handoff between PostgreSQL and the private object store.

## What Changes

Add migration 0029 and opt-in repository writes for ASQ-3 and health-exam originals. Pin the encrypted input before external I/O. Commit the exact verified version with the member-authorized report mutation. Preserve retired object identities for cleanup and reverse transfer.

## Impact

The Web deployment continues to store new originals in PostgreSQL. The isolated adapter requires a separate trusted connection and a household-bound store. See [ADR-0007](../../../docs/adr/0007-object-storage-and-provider-credentials.md).

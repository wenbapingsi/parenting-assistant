## Why

A guardian should be able to open the same report and reuse the same original when a verified copy is registered in object storage.

## What Changes

Use the existing version-bound resolver for ASQ-3 and health-exam downloads and inherited corrections. Bind local filesystem reads to deployment configuration and the household. New reports and corrections continue to store originals in PostgreSQL.

## Impact

The HTTP and form contracts stay compatible. No database migration is required for these reads. Object writes, deletion, cleanup and their proposed migration are described in [ADR-0007](../../../docs/adr/0007-object-storage-and-provider-credentials.md).

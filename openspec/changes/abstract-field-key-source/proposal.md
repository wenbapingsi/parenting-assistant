## Why

Family records encrypted before moving the service must remain readable and keep their existing deduplication fingerprints when the same field keys come from a different source.

## What Changes

Load the field keyring once during startup. Keep local installations on the existing seven-file layout. Exercise an explicitly injected envelope and simulated key management service (KMS) in synthetic tests.

## Impact

The change affects server configuration and composition. The PAF2 format, database schema, permissions and local startup contract remain compatible. Rollback requires the matching keyring including historical encryption keys and the fingerprint key. Real cloud credentials, key rotation, re-encryption and a Web settings control are outside this change. See [ADR-0006](../../../docs/adr/0006-field-key-provider.md).

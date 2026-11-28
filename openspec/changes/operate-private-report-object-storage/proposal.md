## Why

The Web deployment needs an operable write path without loading the journal owner's credentials. Recovering an object-backed report requires a consistent database and file snapshot.

## What Changes

Connect both report repositories to an optional private Unix socket writer. Add local maintenance, paired backup and quarantined restore commands for the dedicated household database and its local encrypted file namespace.

## Impact

The scope covers migration 0029, PostgreSQL 17 and local file storage. Default Web deployments use the existing database path. See [ADR-0007](../../../docs/adr/0007-object-storage-and-provider-credentials.md).

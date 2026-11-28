## Why

ASQ-3 and health-exam downloads need a stable way to locate the authorized original as families move between storage backends. An existing PostgreSQL report must remain readable after the schema upgrade.

## What Changes

Add migration 0028 and a version-bound source lookup for both report types. Historical rows resolve to PostgreSQL. A registered object identifies one exact immutable version. An existing bytea-only client must fail closed when the source is an object.

## Impact

Current uploads continue to write to PostgreSQL. The migration introduces a private object registry and a controlled lookup. Live object writes, cutover and object cleanup remain subsequent work. See [ADR-0007](../../../docs/adr/0007-object-storage-and-provider-credentials.md).

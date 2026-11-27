## Why

A managed PostgreSQL service can provision the application database and its four logins separately from the web service. Operators need to validate the delivered ownership and privileges before applying migrations. On PostgreSQL 17, a tenant that creates the four roles using CREATEROLE retains memberships rejected by the existing database contract.

## What Changes

- Add an offline command to inspect a platform handoff or migrate it using direct, restricted logins.
- Verify the target, access boundaries and migration ledger, including idempotent replay and recognized partial installations.
- Run two independent synthetic CI scenarios: platform handoff and rejection of tenant-created roles.

## Capabilities

### New Capabilities

- `managed-postgres-migrations` covers the database handoff, the offline migration command and both PostgreSQL 17 acceptance scenarios.

## Impact

The platform supplies a dedicated database, schema, and four distinct logins. The command consumes role-specific credentials and reuses the pilot migrator. Local Alpha installation and the existing migration SQL are independent of the managed handoff. A real vendor requires its own capability validation.

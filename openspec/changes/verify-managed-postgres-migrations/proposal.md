## Why

Before choosing a hosted PostgreSQL service, the project needs to know whether its role setup and existing migration runner work without a cluster superuser. The current PostgreSQL integration tests provision the application roles using a superuser.

## What Changes

- Add an independent PostgreSQL 17 CI job for managed-service role setup and migration execution.
- Report which stage failed and how many migrations committed, preserving failures for review.

## Capabilities

### New Capabilities

- `managed-postgres-migrations` verifies the existing pilot database contract using synthetic data and restricted database logins.

## Impact

The workflow uses its own disposable database service. The product database, installer and migration files are outside this change.

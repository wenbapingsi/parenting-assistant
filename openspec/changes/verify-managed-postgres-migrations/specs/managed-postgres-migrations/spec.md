## ADDED Requirements

### Requirement: Exercise restricted role setup and migrations

CI SHALL use a fresh PostgreSQL 17 service and synthetic accounts. The platform account SHALL only issue a bootstrap login. The bootstrap login SHALL have CREATEROLE and CREATEDB without SUPERUSER, BYPASSRLS or ALTER SYSTEM privileges. The production migration runner SHALL connect directly as the database and schema owner with no elevated role attributes.

#### Scenario: A managed-service login creates the application roles

- **WHEN** the bootstrap login creates the migrator, runtime, issuer and maintenance roles
- **THEN** the check inspects the resulting role memberships before exercising the product migration runner

### Requirement: Show the outcome of the actual migration path

The job SHALL report success only when the restricted setup succeeds, migrations 0001 through 0018 are applied in order, and a rerun applies nothing. If setup or migration fails, the job SHALL fail and identify the failing stage and migration progress when available. Diagnostic preparation for a later stage SHALL preserve earlier failures.

#### Scenario: The migrator rejects the role graph before running SQL

- **WHEN** the production migration runner refuses the login before creating its ledger
- **THEN** CI reports that zero migrations committed and the managed compatibility check fails

## Why

Operators need to distinguish a stopped HTTP process from a running process that cannot reach its database. They also need to identify the failing endpoint without collecting family content or credentials.

## What Changes

- Emit one structured, allowlisted request summary on completion.
- Add anonymous liveness and database readiness endpoints to the existing HTTP kernels.
- Document probe results and where to inspect request summaries in the local Alpha.

## Capabilities

### New Capabilities

- `pilot-http-observability` covers request metadata and dependency health on the existing serving boundary.

## Impact

The pilot API uses its existing Fastify logger and runtime PostgreSQL connection pool. Operators use the same listener and log destination as the running process.

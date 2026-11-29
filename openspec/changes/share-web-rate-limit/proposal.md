## Why

Two Web processes serving the same installation currently grant independent request budgets. Restarting a process also clears its counters, so the published limit depends on which process handles the request.

## What Changes

Allow an installation to use PostgreSQL for the existing Web request limit. All replicas serving one origin use the same window, identity rules and response contract. The default single-process mode continues to use Fastify's local store.

## Approved migration 0036

One logged table holds a 32-byte keyed bucket digest, a positive request count and a window expiry. The digest is the primary key. An index on expiry supports bounded cleanup during normal traffic. One database operation increments the current window or starts a fresh one using database time. Only the counter function needs to be executable by the Web runtime. Startup and schema checks must verify that role boundary. Explicit PostgreSQL mode must fail closed if a counter cannot be consumed.

The upgrade starts with an empty table. Existing installations keep their default process-local mode. A stopped installation may downgrade after all shared windows have expired. Until then the downgrade must refuse to discard active budgets. Existing database transfers retain bucket rows and expiry timestamps in the stopped snapshot.

## Impact

Execution Brief 3.5/B5 covers Web request limits. Migration 0036 adds scoped counter access, expiry and guarded downgrade. B7 service addresses are tracked separately.

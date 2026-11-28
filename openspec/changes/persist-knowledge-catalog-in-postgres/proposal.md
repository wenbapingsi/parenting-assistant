## Why

Operators need a PostgreSQL catalog that can reconstruct public reference materials even after disconnecting the original transfer bundle. The existing file catalog defines the publication, withdrawal and citation behavior to preserve.

## What Changes

Add migration 0030, an offline import with revision and manifest checks, and restoration from PostgreSQL version rows and independently retained encrypted objects. Register the release of the last original reference in the same transaction.

## Impact

Deployment operators perform this migration on a frozen catalog. Web continues to use its configured file catalog. The new tables are private to the migrator. Report-object backup tooling checks whether a knowledge catalog is present.

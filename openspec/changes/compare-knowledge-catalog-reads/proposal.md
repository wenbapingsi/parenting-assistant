## Why

Operators preparing a Web storage cutover need to establish whether a file catalog and its PostgreSQL import return the same results for the same version, original and workspace.

## What Changes

Add an offline command using the Web catalog's read projections on two independent, frozen sources. Emit a scoped diagnostic with version identifiers and field names. Preserve the existing Web authority and publication path.

## Impact

The command uses the migration 0030 database and its private encrypted object directory. It runs separately from Web and uses synthetic data for acceptance.

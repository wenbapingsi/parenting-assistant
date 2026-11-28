## Why

A family can start its first cloud installation empty. Once in use, moving to a different server must retain the final acknowledged records, originals and access rules even when the first server is offline.

## What Changes

Add an operator procedure and a repeatable rehearsal of a planned write stop, an independent PostgreSQL 17 restore and verification through the existing HTTPS application. Keep the public endpoint on maintenance until both the restored storage and family workflows have been verified.

## Impact

This delivers the cross-host scenarios in ADR-0007 for the documented storage profile. Verification uses synthetic family data, independent local instances and simulated providers. Changing DNS or running against a real cloud environment is a separate operation.

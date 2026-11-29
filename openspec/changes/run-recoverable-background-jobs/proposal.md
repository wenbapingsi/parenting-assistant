## Why

Report processing needs to survive process replacement and planned moves between hosts. A lost external receipt must be distinguishable from a safe retry.

## What Changes

Add a transactional PostgreSQL job queue, a separately provisioned worker and bounded recovery for authorized, versioned report tasks. Verify ownership and side-effect history after a stopped-source transfer.

## Impact

Migration 0031 starts empty. The first handlers are synthetic acceptance fixtures. Report submission and client OCR preview retain their current interfaces.

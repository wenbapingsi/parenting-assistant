## Why

A received report needs a durable owner and deadline before the application can publish its encrypted original and queue background work. A host transfer must account for originals awaiting review.

## What Changes

Add scoped receipts, exact object publication, transactional enqueue and retirement accounting. Extend database attestation, purge and planned transfer to cover those receipts.

## Impact

0032 upgrades an existing PostgreSQL 17 household from 0031. The upload listener, HTTP API and later Docling integration use this storage contract.

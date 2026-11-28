## Why

Before moving the knowledge catalog to PostgreSQL and object storage, operators need to prove that moving originals preserves publication history and the references used to ground answers.

## What Changes

Provide an offline, bidirectional transfer between a stopped legacy file catalog and a private collection of encrypted objects. Support existing catalog formats and reconstruct a new current-format directory for the existing catalog reader.

## Impact

The operational CLI uses existing PAF2 and BlobStore contracts. Production catalog selection, database migrations and knowledge-engine publication are separate steps.

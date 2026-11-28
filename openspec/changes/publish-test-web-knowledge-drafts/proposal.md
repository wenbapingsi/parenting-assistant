## Why

Administrators can already reopen saved PostgreSQL drafts. They need to publish a reference and check that a family conversation can cite that exact version.

## What Changes

An isolated Web deployment and its private catalog service can opt into first publication through the existing AnythingLLM integration. The catalog records the attempt before transmission and accepts the published version after confirmation from the selected workspace.

## Impact

The change reuses migration 0030, the saved encrypted original and existing authorization and retrieval rules. File, fixed-revision read and draft-only modes keep their existing operations. Changing or withdrawing a current edition is a separate delivery.

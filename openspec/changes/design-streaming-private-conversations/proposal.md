## Why

A parent currently waits for the whole answer before the family chat displays anything. F5 should show progress and useful, checked text early, and let the parent recover the saved answer after a connection loss.

## What Changes

Propose SSE negotiation on the existing member-private first-turn and continuation endpoints, a checked preview for eligible read-only questions, and an exact, read-only receipt lookup. ADR-0009 defines how completion, replacement, revocation, deadlines and replay work.

## Impact

This proposal documents the design. Implementation follows approval. It uses the current encrypted turn model and retains JSON clients, member permissions, feedback and history. No schema migration or live provider call is needed for this design.

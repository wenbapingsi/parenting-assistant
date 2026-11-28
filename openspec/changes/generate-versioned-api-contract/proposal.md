## Why

Web and future iOS developers need a versioned description of the API they can compare with the server revision they deploy. Today they must inspect individual handlers to discover the shape of a request or response.

## What Changes

Generate an OpenAPI document for the current `/v1` routes and TypeScript declarations derived from that document. Pin both byte digests in the repository and provide the full files as CI artifacts. Directly tracking the full generated files is the remaining F1 delivery decision. Run a reproducibility check in CI when the server or client contract changes.

## Impact

Developers can inspect the API offline and review changes with the corresponding server code. The deployed API continues to use its existing authentication, authorization and feature settings.

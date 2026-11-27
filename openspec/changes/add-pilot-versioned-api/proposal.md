## Why

Client developers need a stable versioned path for the existing API and a way to correlate a failed call with its server log. The local management UI already uses the original paths and error codes.

## What Changes

- Accept both API prefixes on the existing listener by rewriting the incoming path before route matching.
- Include the server request ID in application error responses and publish the supported error codes in the contracts package.

## Capabilities

### New Capabilities

- `pilot-versioned-api` covers the two equivalent API prefixes and the client-facing error contract.

## Impact

The API kernel, contracts package and synthetic response checks consume the same protocol. The database schema and stored records are unaffected.

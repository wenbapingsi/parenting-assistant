## Why

A second installation needs its own network and database settings while the existing local installation keeps its working defaults. Anonymous requests through a configured reverse proxy need independent rate limits for different clients.

## What Changes

Apply one validated deployment configuration to the Web listener, browser origin, database identity, request log level and trusted proxies. Reuse the existing cookie, Passkey and authorization flows. Confirm the effective settings through normal startup and a synthetic PostgreSQL / HTTPS test.

## Impact

The local defaults, existing WebAuthn domain settings and pilot migrations remain compatible. Deployment operators can supply a different runtime connection and an explicit proxy allowlist. The scope is B1/B3 in the original refactoring brief.

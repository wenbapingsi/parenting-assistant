## Why

Members currently register passkeys at localhost. A family moving the Web entry to its own HTTPS hostname needs a stable account and an explicit relying party for that address.

## What Changes

Add paired Web origin and RP ID settings, accept the configured host through a TLS reverse proxy, and offer passkey enrollment, sign-in, recovery and code replacement there. Retain the loopback listener and the default local entry. Members already enrolled at localhost use the recovery code to bind a new passkey on the new domain.

## Impact

This changes deployment configuration, HTTP host checks, WebAuthn verification, the login screen and operator instructions. The existing account schema, recovery digests and household data are reused.

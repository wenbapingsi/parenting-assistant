## Why

Family members have existing records and private conversations. An issued claim code should let its recipient enter that same workspace and return using the device's passkey prompt.

## What Changes

Add first enrollment, a one-time recovery-code display, discoverable passkey sign-in and per-session logout to the Web console at the localhost HTTPS origin. Migration 0025 binds verification results to the existing member account.

## Capabilities

### New Capabilities

- `web-passkey-authentication` covers enrollment and return access for existing members.

## Impact

The API and database authorize each session against its original member. The IP-based development entry retains its existing authentication. Apple sign-in, recovery-code redemption and additional credential management follow separately.

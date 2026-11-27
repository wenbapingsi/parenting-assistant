## Why

Members who claimed their existing account have a private recovery code. They need to regain access to the same family workspace after losing their registered passkey.

## What Changes

Add a recovery flow to the existing localhost Web sign-in. Issue a short-lived registration challenge, verify the new passkey, and replace the credential, recovery digest and Web sessions in one database transaction. Present a fresh recovery code once after success. A signed-in member who loses this code can request a replacement after a new passkey check.

## Impact

The Web console, existing account session repository and PostgreSQL migration 0027 participate. Existing family roles, child records and private conversation ownership stay attached to their original IDs. Existing members can use codes issued since migration 0025.

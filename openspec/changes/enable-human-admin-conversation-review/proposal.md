## Why

ADR-0004 permits a family administrator to inspect other members' private conversations manually. The current workspace exposes only its owner's history.

## What Changes

Add a read-only page inside settings to browse by member, find conversations by title or message text and inspect stored messages, feedback and answer diagnostics. Add a scoped database read function with access auditing. Keep ordinary conversation ownership and provider inputs isolated from the review page.

## Capabilities

### New Capabilities

- `admin-conversation-review` covers manual access, review auditing and isolation from assistant requests.

## Impact

Migration 0026 adds controlled access and audit storage. Both API prefixes serve the same reviewed actions. Existing stored conversations stay encrypted. Administrators need their current family membership and administration duty on each request.

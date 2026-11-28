## Why

An administrator needs to maintain reference documents using the isolated PostgreSQL-backed Web catalog. A saved draft must survive closing the page and restarting the service.

## What Changes

Add a draft mode to the existing private catalog service and use the normal Web upload, list and download actions. Keep the file deployment and the fixed-revision reader available.

## Impact

The private catalog service uses migration 0030 and the existing encrypted object store. The Web process retains its existing member authorization and session checks. Saving a draft requires no knowledge engine or model call.

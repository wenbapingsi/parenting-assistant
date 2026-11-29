## Why

A member needs an acknowledgement before a private turn finishes and a way to check its stored answer after a connection loss. ADR-0009 approved these server capabilities as the first F5 delivery.

## What Changes

Negotiate a final-only event stream on the first-turn and continuation endpoints. Add an exact read-only receipt. Serialize competing writes across Web processes and bind the final transaction to the lock-owning database connection.

## Impact

The deployment can enable SSE separately. Existing JSON clients and saved records work with the same schema. This delivery does not yet render partial model text or change the Web chat client.

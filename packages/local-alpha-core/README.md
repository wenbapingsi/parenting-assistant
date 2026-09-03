# Local real-text Alpha core package

This package contains the first product-first, composition-level real-text path:

```text
authenticated principal + bounded text
  -> local input safety
  -> one approved family-sensitive provider
  -> strict read-only structured output
  -> local output safety
  -> encrypted member-private turn
```

Implemented now:

- arbitrary bounded non-health text instead of a fixed fixture;
- at most four recent turns from the same member only;
- one OpenAI Responses adapter with explicit approval/region/retention inputs;
- no model-issued records, plans, citations, tools, streaming, web, or fallback provider;
- fixed health-off and provider-failure replies;
- request validation before provider disclosure and reply-size validation before persistence;
- encrypted idempotent persistence through the existing local-pilot turn repository.

This package remains a library rather than a service. The repository now composes it through the
explicit `alpha:bootstrap`, `alpha:start`, and `alpha:ask` local-only path; see the
[local real-text Alpha runbook](../../docs/runbooks/local-real-text-alpha.md). That path is
`productionReady=false` and still lacks automatic retention, consent withdrawal, physical purge, a
readiness record, and a provider approval record. A configuration approval ID is not evidence of a
completed provider review.

## Context

The existing Alpha composes an OpenAI adapter at startup and its launcher requires the OpenAI key,
region, retention choice, and approval flag. The browser UI therefore cannot complete setup itself.
The existing runtime secret directory also has an exact seven-file contract, so provider settings
cannot safely be added to that directory.

## Decisions

### Fixed catalog, editable credentials

The application owns provider IDs, labels, exact models, regions, and base URLs. The user may
provide only an API key, a reviewed retention choice, and—only for Qwen—an optional Beijing
workspace ID. The model is returned for transparency but fixed to the reviewed catalog; arbitrary
models, base URLs, and headers are not accepted.

### Separate local private vault

Provider configuration is stored in an owner-only directory adjacent to, rather than inside, the
exact runtime secret bundle. The file is written atomically with owner-only permissions. Its public
projection reports only whether a credential exists and which model is configured; the API key is
never returned.

This is deliberately local Alpha custody, not a production secret manager. A later deployment can
replace the vault port with a platform keychain or managed secret store.

### One request, one provider snapshot

The generation router snapshots the currently selected adapter at request entry. Updating or
switching configuration affects later requests and does not alter an in-flight call. Errors produce
the existing local fallback behavior and never trigger another provider.

### Avoid implicit cross-provider history disclosure

The first provider-admin version sends no persisted recent-turn context to a dynamically selected
provider. The current request is still sent normally. Provider-scoped history can be added later
after exact provider provenance is persisted per turn.

### Authorization

Both authenticated spouses may see the non-secret status projection. Only the fixed husband/admin
principal with active database authority may save, test, or select a provider. The server derives
this authorization from the authenticated session; no role supplied by the browser is trusted.

## Non-goals

- Remote or production administration
- Arbitrary OpenAI-compatible endpoints
- Automatic fallback, retry across vendors, load balancing, or key rotation
- Browser storage of credentials
- Provider-scoped conversation history in this slice

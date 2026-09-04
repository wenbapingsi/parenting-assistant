## Why

The local real-text Alpha can now be exercised through a browser, but it still requires one OpenAI
credential to be injected before startup. That makes the shortest product-learning loop needlessly
operator-heavy and prevents the household from trying commonly available mainland-China model APIs.

This change adds one small, local-only generation-provider settings surface. The Alpha can start
without a provider, an authenticated household administrator can configure and test one of a fixed
catalog of providers, and the selected provider is used for the next new turn.

## What Changes

- Add a code-owned catalog for OpenAI, MiniMax, Qwen, GLM, and Kimi, with fixed official API
  destinations and exact reviewed model identifiers.
- Add an owner-only local credential vault outside the browser and PostgreSQL data store.
- Add authenticated settings routes and a Web UI section for saving, testing, and selecting a
  provider without ever returning its API key.
- Replace the startup-time OpenAI binding with a request-time selected-provider router. A request
  uses one provider snapshot and never falls through to a second provider.
- Allow keyless Alpha startup. Until a provider is configured and selected, chat remains locally
  unavailable while provider settings and login continue to work.
- Keep the feature local, single-household, text-only, non-production, and health-answer-disabled.

## Capabilities

### New Capabilities

- `local-alpha-provider-admin`: Local credential configuration and explicit selection for the fixed
  Alpha generation-provider catalog.

### Modified Capabilities

- `local-real-text-alpha`: The former single-provider startup binding becomes a local runtime
  selection, without adding fallback, remote administration, or production readiness.

## Impact

- The normal `alpha:web` path no longer needs an API key or provider-review environment variables.
- Provider credentials are persisted in a separate private local file and are never sent back to
  the Web UI.
- Switching providers affects the next new request. Provider-backed cross-turn context is disabled
  in this first multi-provider slice so prior text is not silently disclosed to a newly selected
  vendor.
- `productionReady` remains `false`.

# ADR: Local Alpha provider administration uses a fixed catalog and owner-only vault

- Status: accepted for the supervised local Alpha only
- Decision date: 2026-09-04
- Owner: repository maintainers and household product owner
- Revisit when: provider provenance is persisted per turn, remote deployment is proposed, or the
  local file vault is replaced with a platform secret store

## Context

The first real-text Alpha bound one reviewed OpenAI credential at process startup. That proved the
provider path, but made local product testing depend on several shell variables and prevented the
household from trying commonly available mainland-China model APIs. Putting arbitrary endpoints,
headers or credentials in the browser would weaken the existing loopback, data-handling and secret
custody boundaries.

The product needs a small local administration surface, not a general provider marketplace. It must
start before a provider is configured, keep credentials out of PostgreSQL and browser storage, and
make a provider switch unambiguous for each request.

## Decision

### The provider catalog is owned by code

The Alpha exposes exactly the following generation destinations and defaults:

| Provider | Fixed destination                                                    | Default model             | Optional coordinate                                                                                                            |
| -------- | -------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| OpenAI   | `https://api.openai.com/v1/responses`                                | `gpt-5.4-mini-2026-03-17` | none                                                                                                                           |
| MiniMax  | `https://api.minimax.cn/v1/chat/completions`                         | `MiniMax-M3`              | none                                                                                                                           |
| Qwen     | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` | `qwen3.7-plus`            | a validated workspace ID selects only `https://{workspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions` |
| GLM      | `https://open.bigmodel.cn/api/paas/v4/chat/completions`              | `glm-5.2`                 | none                                                                                                                           |
| Kimi     | `https://api.moonshot.cn/v1/chat/completions`                        | `kimi-k3`                 | none                                                                                                                           |

For Qwen only, the administrator may provide the bounded workspace ID. Models remain fixed to the
reviewed catalog because each provider exposes different structured-output and reasoning
parameters; a model with a valid-looking name is not necessarily compatible. The API accepts no
arbitrary model, URL, redirect target, header, tool, web/file access, streaming mode or fallback
chain. Each provider adapter uses a minimal fixed request shape, a fixed thinking setting and strict
local structured-output validation.

MiniMax M3 does not provide protocol-level JSON Schema enforcement on the selected Chat
Completions path. Its adapter therefore uses a fixed low temperature, a complete schema-shaped
runtime example, disabled/split thinking, and narrowly normalizes only one leading documented
`<think>` block or one whole-response JSON fence. The remaining JSON still must pass the original
strict schema; surrounding prose, missing/extra fields and multiple values remain invalid. Optional
upstream IDs/model/accounting metadata are parsed independently and cannot invalidate otherwise
valid content. This is single-response normalization, not a repair request or retry.

### Credentials remain in an owner-only local vault

The normal `alpha:web` process starts with only the bootstrap-generated runtime secret root. After
login, a provider API key is sent once over the same-origin loopback HTTPS administration route and
written atomically to a separate local vault adjacent to, but not inside, the exact runtime secret
bundle. The vault directory is owner-only and its versioned file is owner read/write only. It is not
the browser, PostgreSQL family data, a log, an API response or a committed environment file.

The public settings projection contains only the fixed catalog, configured flags, non-secret model
coordinates, current selection and the caller's management permission. A saved key is never
returned, even to the administrator; replacing it requires entering the complete new key.

This vault is appropriate only for the single-user local Alpha. It is not a production secret
manager and does not make the feature remotely administrable or production-ready.

### Authorization comes from the authenticated principal

Active members can view the redacted provider state. Saving a credential, running a connection test and selecting a provider require the current system administrator duty. Each request resolves that duty from the database. Mutations also require the same-origin boundary and the session CSRF token. The two local login identities retain their family relationships after a change of duties. [Member governance](0004-member-roles-and-permissions.md)

The connection test sends only a fixed synthetic fixture using the complete Alpha response shape.
Its success demonstrates connectivity and response-contract compatibility, not permission to process family data. Saving a provider also
requires a reviewed `none` or `contractual` retention choice and explicit confirmation that the
exact provider/account/model is approved for the Alpha's family-data projection.

### One new request uses one provider snapshot

At the start of generation, the router snapshots exactly one selected, configured and
family-data-approved provider. A configuration or selection change affects the next new request and
does not redirect an in-flight call. Authentication failure, rate limit, timeout, cancellation,
invalid output or any other provider failure follows the existing local unavailable/fallback path;
it never sends the request to a second provider.

A newly generated fallback may return only a code-owned, content-free failure category so the Web UI
can distinguish authentication, rate limit, timeout, rejected request, invalid structured output,
intent mismatch, and post-generation safety rejection. Upstream messages and bodies remain absent;
the diagnostic is not persisted and therefore is not claimed for a stored replay.

Until the database persists exact provider provenance for every turn, dynamically selected provider
calls receive only the current normalized request and code-owned non-text context. They do not
receive previously persisted turn text. This intentionally trades multi-turn provider memory for a
clear disclosure boundary during the first multi-provider Alpha.

### Keyless startup fails closed for chat

Login, session recovery, logout and provider settings remain available when the vault is empty or no
provider is selected. New chat submission is disabled until a configured provider is explicitly
selected. The fixed loopback address, text-only scope, disabled health answers and
`productionReady=false` state do not change.

## Consequences

- Local setup no longer requires an API key or provider-review variables in the shell.
- The household can configure OpenAI, MiniMax, Qwen, GLM and Kimi without broadening network
  destinations.
- A provider switch is deterministic for new work and cannot silently become cross-vendor fallback.
- Existing turn text is not used as provider context in dynamic mode; provider-scoped history needs a
  future provenance-aware design.
- Removing a browser value or ending a session does not delete the local vault. Vault lifecycle,
  reviewed teardown and production secret management remain separate work.
- This decision does not approve any provider for production or establish data residency, retention
  or contractual compliance merely from an endpoint hostname, stored checkbox or successful test.

## Rejected alternatives

- Environment variables for every vendor: keeps setup operator-heavy and makes runtime selection
  awkward.
- Browser or `localStorage` credential persistence: exposes long-lived bearer secrets to client-side
  state.
- Arbitrary OpenAI-compatible base URLs or headers: turns local settings into an uncontrolled network
  and credential-exfiltration surface.
- Automatic failover across providers: discloses one family request to more vendors than the user
  selected.
- Reusing recent turns after a provider switch: silently shares historical text without persisted
  provider provenance.

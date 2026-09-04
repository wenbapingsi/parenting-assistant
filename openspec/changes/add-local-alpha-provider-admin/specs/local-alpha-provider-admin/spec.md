## ADDED Requirements

### Requirement: Alpha SHALL expose a fixed local generation-provider catalog

The system SHALL expose only the code-owned OpenAI, MiniMax, Qwen, GLM, and Kimi provider IDs,
labels, official destinations, exact models, and provider-specific optional coordinates. The
operator MAY provide a bounded Beijing workspace ID for Qwen. The operator SHALL NOT configure an
arbitrary model, URL, redirect target, request header, tool, web access, file access, streaming mode,
or fallback chain.

#### Scenario: Administrator views available providers

- **WHEN** an authenticated Alpha member opens provider settings
- **THEN** the API returns the fixed catalog, configured flags, non-secret model settings, current
  selection, and whether that member may manage it, without returning any API key

#### Scenario: Browser submits an arbitrary destination

- **WHEN** a settings request contains an unknown provider, extra property, URL, or header
- **THEN** the API rejects the request before persistence or outbound disclosure

### Requirement: Provider credentials SHALL remain in local private server custody

The system SHALL persist provider credentials only in a separate owner-only local vault outside the
browser, PostgreSQL family data, logs, responses, and exact runtime secret bundle. It SHALL validate
a bounded versioned document, reject links and unsafe file identities, and publish updates
atomically. Public projections, failures, and connection-test responses SHALL NOT contain a full or
partial API key.

#### Scenario: Administrator saves a provider credential

- **WHEN** the authenticated Alpha administrator submits a valid key, catalog model, reviewed retention
  choice, and explicit family-data approval
- **THEN** the server writes the private vault and returns only a redacted configured projection

#### Scenario: Alpha restarts

- **WHEN** the process restarts with an intact private provider vault
- **THEN** configured flags, catalog models, and the selected provider are restored without requiring
  an environment-variable key or returning the key to the browser

### Requirement: Only the authenticated local administrator SHALL mutate provider settings

The system SHALL derive management authority from the authenticated session and active database
authority. Both fixed adult members MAY view the non-secret projection, but only the code-owned
husband/admin principal MAY save, test, or select provider configuration. Every mutation SHALL
require the existing same-origin transport boundary and CSRF proof.

#### Scenario: Wife views provider status

- **WHEN** the authenticated wife requests provider settings
- **THEN** she receives the redacted state with `canManage=false`

#### Scenario: Non-administrator attempts a mutation

- **WHEN** the wife, an unauthenticated caller, or a caller without active authority saves, tests, or
  selects a provider
- **THEN** the request is rejected and neither the vault nor selected provider changes

### Requirement: Each new turn SHALL use exactly one selected-provider snapshot

The Alpha SHALL snapshot the selected, configured, family-data-approved provider at the start of a
new generation call. A provider change SHALL affect the next call but SHALL NOT redirect an
in-flight call. Provider error, timeout, cancellation, invalid output, missing configuration, or no
selection SHALL use the existing local unavailable/fallback behavior and SHALL NOT call another
provider.

Until provider provenance is persisted with turns, the dynamic-provider composition SHALL send no
prior persisted turn context to a provider. It SHALL disclose only the current normalized request
and code-owned non-text context.

For a selected provider without protocol-level JSON Schema enforcement, the adapter SHALL use
code-owned low-variance generation settings and a complete schema-shaped example. It MAY remove
only a documented, whole-response thinking wrapper or one whole-response JSON code fence before
strict schema validation. It SHALL NOT scan arbitrary prose for JSON, infer missing business
fields, accept extra fields, or make a repair call. Malformed optional upstream accounting metadata
SHALL be ignored rather than invalidate otherwise valid, strictly validated content.

#### Scenario: Administrator switches provider

- **WHEN** the administrator selects a configured provider while no request is in flight
- **THEN** the next new turn calls that provider exactly once and does not call the formerly selected
  provider

#### Scenario: Selected provider fails

- **WHEN** the selected provider rejects, times out, or returns invalid structured output
- **THEN** the Alpha produces its fixed local failure behavior without disclosing the request to any
  second provider
- **AND** a newly generated fallback MAY include only a code-owned content-free failure category and
  SHALL NOT include an upstream error message, response body, request ID, or credential material

#### Scenario: MiniMax wraps one valid structured answer

- **WHEN** MiniMax returns one valid schema-conforming JSON value inside its documented leading
  thinking wrapper or one whole-response JSON fence
- **THEN** the adapter removes only that wrapper, validates the remaining value strictly, and uses
  no additional provider call
- **AND** prose-prefixed, unfinished, multi-value, missing-field, or extra-field content remains
  invalid

### Requirement: Keyless startup SHALL preserve the local product setup path

The local real-text Alpha SHALL start without a configured generation credential. Login, session
recovery, logout, provider settings, and provider configuration SHALL remain available. New private
turn submission SHALL be visibly disabled by the browser until a configured provider is selected.
The feature SHALL remain loopback-only, single-household, text-only, health-answer-disabled, and
`productionReady=false`.

#### Scenario: First keyless launch

- **WHEN** the Alpha starts with no provider vault or with no selected provider
- **THEN** an administrator can log in and configure a provider in the Web UI while no family text is
  sent externally

## ADDED Requirements

### Requirement: Run the same server with explicit deployment settings

The application SHALL validate its HTTPS listener, public origin, database coordinates, runtime connection, log level and trusted proxies before serving requests. With no overrides it SHALL preserve the existing local profile.

#### Scenario: Use a second installation

- **WHEN** the operator starts the application with a different port, HTTPS origin and prepared database schema and roles
- **THEN** the normal Web listener uses the selected port, its readiness check verifies the selected database and Web authentication is bound to the public origin
- **AND** database identity or origin configuration errors fail without disclosing connection secrets

#### Scenario: Preserve the local profile

- **WHEN** no deployment overrides are specified
- **THEN** the existing loopback listener, private database bundle, local login options and request logging behavior remain available

### Requirement: Attribute rate limits to the correct client

The application SHALL use an explicit proxy allowlist for anonymous client IP rate limits and SHALL keep browser origin, Host and Passkey checks independent of forwarded headers.

#### Scenario: Requests arrive through a configured proxy

- **WHEN** the configured proxy forwards requests from multiple clients
- **THEN** each client has a separate anonymous rate limit, and requests beyond a client's quota use the existing rate-limit response

#### Scenario: A client connects directly

- **WHEN** an untrusted peer sends forwarding headers
- **THEN** the limiter uses its connection address and the configured browser origin and authentication policy still apply

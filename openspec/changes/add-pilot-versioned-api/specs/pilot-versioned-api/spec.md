## ADDED Requirements

### Requirement: Clients can use either API prefix

For each active `/pilot/v1/*` endpoint the server SHALL accept the matching `/v1/*` request on the same listener. Both prefixes SHALL use the same registered handler, parameters, query, body, authentication, CSRF checks, idempotency and rate-limit state.

#### Scenario: A client switches prefixes while retrying a write

- **WHEN** an authenticated member resends the same idempotent write through the other prefix with the same `Idempotency-Key` header
- **THEN** both requests yield the existing operation result and the operation occurs once

#### Scenario: An endpoint is disabled in the running mode

- **WHEN** a client requests that endpoint using either prefix
- **THEN** both requests observe the same disabled route and authorization boundaries

### Requirement: A client can correlate an API failure with its request log

The server SHALL return a public error code, message and server-generated `requestId` for application or router errors, preserving the existing public fields and HTTP status. The contracts package SHALL export the public codes. The corresponding request log SHALL contain the same request ID. The health probes retain their separate status-only contract.

#### Scenario: A client supplies its own request identifier

- **WHEN** a request includes a client request-ID header and fails authentication
- **THEN** the error response contains the existing authentication code and message, and its request ID matches the server log for that call

#### Scenario: The router rejects a malformed path

- **WHEN** the router rejects an invalid path encoding
- **THEN** the client receives the existing framework fields and a request ID that identifies the failed call

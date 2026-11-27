## ADDED Requirements

### Requirement: Request logs contain only operational metadata

The API SHALL record completed HTTP requests using only a server-generated request ID, method, registered route template, HTTP status, elapsed time and an optional bounded error code. The logger SHALL omit raw paths, query values, headers, cookies, bodies, internal exceptions and family data.

#### Scenario: A request includes private input or targets an unknown path

- **WHEN** a request includes private markers in its path, query, headers or payload, or an exception contains such a marker
- **THEN** the log contains a registered route template or a fixed unmatched marker and none of the private markers

### Requirement: Operators can check the process and database separately

The API SHALL serve anonymous GET probes on its existing transport. Liveness SHALL return 200 independently of the database. Readiness SHALL return 200 after a successful database query or 503 when the query fails or times out. Responses SHALL contain only a status. Probes SHALL access no family records or external services.

#### Scenario: The database is unavailable

- **WHEN** the database connection fails or exceeds the two-second probe deadline
- **THEN** `/readyz` returns 503 with status `unavailable` and `/healthz` still returns 200 with status `ok`

#### Scenario: A monitor checks a recovered database

- **WHEN** an anonymous monitor sends GET requests to the expected host after the database recovers
- **THEN** both probes return 200 with status `ok` without browser-specific headers or a session

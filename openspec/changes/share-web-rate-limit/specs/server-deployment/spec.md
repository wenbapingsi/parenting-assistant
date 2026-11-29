## ADDED Requirements

### Requirement: Share the Web request budget across processes

A deployment using the PostgreSQL store SHALL count requests atomically across all Web processes serving its origin. It SHALL preserve the existing 60 requests per 60 seconds, the window beginning at the first request, the member and trusted client IP rules, both API prefixes, and the probe exemptions.

#### Scenario: Split requests between replicas and restart one

- **WHEN** a client consumes 60 requests across two listening processes and tries again through either process, including after a restart within the window
- **THEN** it receives the existing 429 response and a positive Retry-After for the remaining window
- **AND** another client retains its own quota, and the original client receives a fresh allowance when its window expires

#### Scenario: Limit counter storage and handle an outage

- **WHEN** a Web process consumes a budget
- **THEN** only a deployment-scoped, keyed digest, count and expiry are persisted, and expired buckets are eligible for bounded cleanup
- **WHEN** the shared store fails during a request
- **THEN** the request stops with the existing generic 503 envelope and the handler does not run
- **AND** the liveness and database readiness probes keep their independent semantics

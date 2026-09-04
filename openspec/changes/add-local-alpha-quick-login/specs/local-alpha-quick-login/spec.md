## ADDED Requirements

### Requirement: Quick login SHALL be an explicit exact-composition capability

The system SHALL default local quick login to disabled. It MAY enable quick login only when the
real-text Alpha is explicitly enabled and the runtime is the exact `real_text_alpha_https`
composition listening on literal `127.0.0.1:3444` over its existing TLS boundary. Synthetic, demo,
unlistened, durable, production, LAN, alternate-host, and alternate-port compositions SHALL reject
or omit the capability.

The normal `alpha:web` wrapper MAY explicitly enable quick login for the supervised local product
loop. A generic development mode or ambient environment SHALL NOT enable it implicitly.

#### Scenario: Normal local Web UI starts

- **WHEN** the operator starts the exact Alpha through `alpha:web`
- **THEN** the login-options projection reports quick login available on the fixed loopback HTTPS
  origin and the UI may show the two identity choices

#### Scenario: Another composition requests quick login

- **WHEN** quick login is true for an unlistened, synthetic, demo, durable, production, non-loopback,
  or alternate-port composition
- **THEN** configuration or composition fails closed before exposing a quick-login route

### Requirement: Public Alpha document SHALL admit exact external top-level navigation

The code-owned static `GET /` document MAY accept a browser navigation marked `cross-site` only
when `Origin` is absent and Fetch Metadata is exactly `navigate`/`document`. Code-owned script and
stylesheet resources SHALL remain limited to exact same-origin subresource requests. Every API route
SHALL retain its existing same-origin transport boundary, and mutation routes SHALL additionally
retain exact Origin and CSRF checks.

#### Scenario: Operator follows an IDE or chat link

- **WHEN** `GET /` arrives without Origin and with exactly `Sec-Fetch-Site: cross-site`,
  `Sec-Fetch-Mode: navigate`, and `Sec-Fetch-Dest: document`
- **THEN** the service serves the static Alpha document
- **AND** equivalent cross-site requests for scripts, stylesheets, or API routes remain forbidden

#### Scenario: External request is not an exact top-level document navigation

- **WHEN** a cross-site request includes Origin, targets an iframe/subresource/API, uses another
  Fetch Metadata mode or destination, or supplies duplicate metadata
- **THEN** the transport boundary rejects it before authentication or business handling

### Requirement: Quick login SHALL map a fixed identity enum on the server

The quick-login request SHALL accept exactly one `identity` field whose value is `husband` or
`wife`. The server SHALL map the enum to the code-owned household and member principal. The request
SHALL NOT supply or override a UUID, household, role, administrator state, permission, redirect, or
session lifetime.

Before session issuance, the server SHALL verify through the runtime database that the mapped
member has active authority. Unknown, revoked, deleting, stopped, or database-unavailable authority
SHALL fail closed without issuing a session.

#### Scenario: Tester selects husband

- **WHEN** a same-origin caller posts the exact `husband` identity while that fixed member has active
  authority
- **THEN** the server issues a session for the code-owned husband/admin principal without trusting a
  browser-supplied role or member ID

#### Scenario: Caller submits a wider identity

- **WHEN** a caller submits an unknown identity, UUID, role, extra property, or malformed body
- **THEN** the route rejects the request before session issuance or authenticated business access

#### Scenario: Selected member lacks current authority

- **WHEN** the fixed member is revoked or the household is deleting/stopped, or authority cannot be
  verified
- **THEN** quick login fails closed and no new session or CSRF token becomes usable

### Requirement: Quick login SHALL reuse the existing bounded session and CSRF behavior

A successful quick login SHALL call the same session issuance boundary used after proof redemption.
It SHALL preserve the existing short TTL, secure HttpOnly same-origin cookie, CSRF token, recovery,
logout, renewal, principal binding, and active-authority checks. Downstream provider and private-turn
routes SHALL derive identity and authorization only from the session and database, never from the
quick-login request body or browser state.

#### Scenario: Quick session enters the product loop

- **WHEN** either fixed identity completes quick login
- **THEN** provider settings and private turns enforce the same session, CSRF, role, member isolation,
  and current database authority rules as a session obtained through proof redemption

#### Scenario: Quick session expires

- **WHEN** its code-owned short TTL elapses or logout clears it
- **THEN** authenticated routes reject it and the tester must deliberately select an identity or use
  a valid proof again

### Requirement: Proof redemption SHALL remain an independent strict login path

The existing proof route SHALL retain its exact request schema, signature and claim checks,
persistent atomic single-use consumption, expiry, replay rejection, and session response. It SHALL
remain available as an advanced Web UI entry when quick mode is enabled. A missing, expired,
consumed, malformed, or otherwise invalid proof SHALL NOT fall through to quick login.

#### Scenario: Tester exercises strict authentication

- **WHEN** the tester imports a valid unconsumed member proof through the advanced login control
- **THEN** the system consumes it exactly once and creates the existing bounded session without
  invoking the quick-login route

#### Scenario: Proof redemption fails while quick mode exists

- **WHEN** proof redemption rejects an expired, consumed, or invalid proof
- **THEN** that request remains rejected and no quick session is created implicitly

### Requirement: The product SHALL disclose that quick login is not member authentication

The Web UI and runbook SHALL state that quick login proves only the locally selected identity and
does not prove possession of a member proof. They SHALL state that another person or process able to
reach the service on the same machine can select either identity, including husband/admin. The mode
SHALL be described only as a convenience for supervised testing on a trusted, single-user local
machine and SHALL remain `productionReady=false`.

Loopback TLS, same-origin checks, CSRF, short sessions, and active database authority SHALL NOT be
presented as a replacement for real user authentication.

#### Scenario: Login screen offers identity buttons

- **WHEN** quick login is available
- **THEN** the screen displays the local-only trust warning near the identity controls and keeps the
  proof path visibly available for stricter authentication testing

#### Scenario: Operator evaluates readiness

- **WHEN** the quick-login product journey succeeds
- **THEN** the result supports only the attended single-machine Alpha and does not authorize shared
  hosts, LAN/Internet exposure, unattended use, another household, or production deployment
